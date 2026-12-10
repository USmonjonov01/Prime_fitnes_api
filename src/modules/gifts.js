import { Router } from "express"
import rateLimit from "express-rate-limit"
import { z } from "zod"
import { prisma } from "../db.js"
import { validate } from "../middleware/validate.js"
import { AppError, badRequest, conflict, notFound } from "../utils/errors.js"
import { DAY_MS, dayKey, endOfDay } from "../utils/time.js"
import { stateOf, visitsLeftOf } from "../utils/subscription.js"
import { logActivity } from "../utils/activity.js"

// Mijozdan mijozga hadiya. /api/me/gifts ostida ulanadi (me.js da authenticate + customerOnly allaqachon bor).
const router = Router()

export const GIFT_DAILY_LIMIT = 3 // kuniga: 3 ta hadiya qilish va 3 ta hadiya olish (alohida sanaladi)
const GIFT_VALID_DAYS = 7 // hadiya qilingan kun shuncha kun ichida ishlatilmasa, muddati tugaydi

// Boshqa mijozning to'liq ismi ko'rsatilmaydi: kodlar ketma-ket (001, 002...), shuning uchun to'liq ism chiqsa
// har kim hamma mijozlarning ismini yig'ib olardi. "Azizbek Usmonjonov" -> "Azizbek U."
export const maskName = (fullName) => {
  const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0]} ${[...parts[1]][0]}.`
  const only = parts[0] ?? ""
  return `${[...only][0] ?? ""}${"*".repeat(Math.min(Math.max([...only].length - 1, 0), 5))}`
}

const peerOut = (u) => ({ code: u.code, name: maskName(u.fullName) })

// Qidirish va hadiya qilish bitta limit hisobini bo'lishadi: kod terib mijozlarni topishga urinish tez to'xtaydi
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  keyGenerator: (req) => req.user.id,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) => next(new AppError(429, "RATE_LIMIT", "Urinishlar juda ko'p. Birozdan keyin urinib ko'ring.")),
})

const codeBody = z.object({ code: z.string().trim().min(1).max(20) })

const NOT_FOUND = "Bunday kodli faol mijoz topilmadi" // bloklangan va mavjud bo'lmagan kod bir xil javob oladi

// Faqat faol mijoz va o'zi emas
async function findRecipient(code, me) {
  if (me.code && code === me.code) throw badRequest("Bu o'zingizning kodingiz", "GIFT_SELF")
  const user = await prisma.user.findFirst({ where: { role: "CUSTOMER", status: "ACTIVE", code } })
  if (!user) throw notFound(NOT_FOUND, "GIFT_RECIPIENT_NOT_FOUND")
  return user
}

/* GET /me/gifts: bugungi hisob va oxirgi hadiyalar (ikkinchi tomon faqat maskalangan ism va kod bilan) */
router.get("/", async (req, res) => {
  const today = dayKey()
  const [given, received, items] = await Promise.all([
    prisma.gift.count({ where: { fromUserId: req.user.id, dayKey: today } }),
    prisma.gift.count({ where: { toUserId: req.user.id, dayKey: today } }),
    prisma.gift.findMany({
      where: { OR: [{ fromUserId: req.user.id }, { toUserId: req.user.id }] },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { from: { select: { fullName: true, code: true } }, to: { select: { fullName: true, code: true } } },
    }),
  ])
  res.json({
    limit: GIFT_DAILY_LIMIT,
    given_today: given,
    received_today: received,
    items: items.map((g) => {
      const mine = g.fromUserId === req.user.id
      return { id: g.id, direction: mine ? "given" : "received", other: peerOut(mine ? g.to : g.from), at: g.createdAt }
    }),
  })
})

/* GET /me/gifts/lookup?code=003: kod egasini tasdiqlash uchun ko'rsatadi (maskalangan ism) */
router.get("/lookup", limiter, validate({ query: codeBody }), async (req, res) => {
  const user = await findRecipient(req.valid.query.code, req.user)
  res.json(peerOut(user))
})

/* POST /me/gifts { code }: o'z abonementimdan 1 tashrifni kod egasiga hadiya qilish.
   Hammasi bitta tranzaksiyada: ikkala mijoz qatori qulflanadi (kunlik limit parallel so'rovlarda aylanib o'tilmasin),
   hadiya qiluvchining tashrifi ayiriladi, oluvchiga narxi 0 bir kunlik abonement yaratiladi.
   Hadiya qilingan abonementdan qayta hadiya qilib bo'lmaydi (zanjir yo'q). Daromadga kirmaydi (gifted: true). */
router.post("/", limiter, validate({ body: codeBody }), async (req, res) => {
  const giver = req.user
  const receiver = await findRecipient(req.valid.body.code, giver)

  const plan = await prisma.plan.findFirst({ where: { months: null }, orderBy: { sortOrder: "asc" } }) // bir kunlik tur
  if (!plan) throw new AppError(400, "BAD_PLAN", "Bir kunlik abonement turi topilmadi")

  const now = new Date()
  const today = dayKey(now)
  const validUntil = endOfDay(new Date(now.getTime() + (GIFT_VALID_DAYS - 1) * DAY_MS))

  const { source, sub } = await prisma.$transaction(async (tx) => {
    // id tartibida qulflanadi: ikki mijoz bir-biriga bir vaqtda hadiya qilsa ham o'zaro to'siq (deadlock) bo'lmaydi
    await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${giver.id}, ${receiver.id}) ORDER BY id FOR UPDATE`

    const fresh = await tx.user.findUnique({ where: { id: receiver.id }, select: { status: true } })
    if (fresh?.status !== "ACTIVE") throw notFound(NOT_FOUND, "GIFT_RECIPIENT_NOT_FOUND")

    const gave = await tx.gift.count({ where: { fromUserId: giver.id, dayKey: today } })
    if (gave >= GIFT_DAILY_LIMIT) throw conflict(`Bugun ${GIFT_DAILY_LIMIT} ta hadiya limitingiz tugadi. Ertaga qayta urinib ko'ring.`, "GIFT_LIMIT_GIVEN")
    const got = await tx.gift.count({ where: { toUserId: receiver.id, dayKey: today } })
    if (got >= GIFT_DAILY_LIMIT) throw conflict("Bu mijoz bugun boshqa hadiya qabul qila olmaydi.", "GIFT_LIMIT_RECEIVED")

    // eng yaqin tugaydigan oddiy (hadiya bo'lmagan) faol abonementdan
    const subs = await tx.subscription.findMany({ where: { userId: giver.id, status: "ACTIVE", gifted: false }, orderBy: { endDate: "asc" } })
    const source = subs.find((s) => stateOf(s, now) === "active")
    if (!source) throw conflict("Hadiya qilish uchun faol abonementingiz yo'q.", "GIFT_NO_SUBSCRIPTION")

    // visitUsed hali o'qiganimizday bo'lsagina oshiriladi: xodim shu paytda kirishni belgilasa, tashrif ikki marta sarflanmaydi
    const claimed = await tx.subscription.updateMany({
      where: { id: source.id, visitUsed: source.visitUsed, status: "ACTIVE" },
      data: { visitUsed: { increment: 1 } },
    })
    if (claimed.count !== 1) throw conflict("Bir vaqtda o'zgarish bo'ldi. Qayta urinib ko'ring.", "RETRY")

    const sub = await tx.subscription.create({
      data: {
        userId: receiver.id,
        planId: plan.id,
        startDate: now,
        endDate: validUntil,
        price: 0,
        visitTotal: 1,
        soldById: giver.id,
        gifted: true,
      },
    })
    await tx.gift.create({
      data: { fromUserId: giver.id, toUserId: receiver.id, fromSubscriptionId: source.id, toSubscriptionId: sub.id, dayKey: today },
    })
    return { source, sub }
  })

  // Jurnal: xodim ikkala mijozda ham belgini ko'radi. Boshqa mijozning to'liq ismi emas, maskalangani va kodi yoziladi
  // (mijozning o'z lentasi /me/activity ham shu ma'lumotni oladi).
  await logActivity({ type: "GIFT_SENT", customerId: giver.id, data: { peer: peerOut(receiver) } })
  await logActivity({ type: "GIFT_RECEIVED", customerId: receiver.id, data: { peer: peerOut(giver), validUntil: sub.endDate.toISOString() } })

  res.status(201).json({
    to: peerOut(receiver),
    visits_left: visitsLeftOf(source) - 1,
    valid_until: sub.endDate,
  })
})

export default router
