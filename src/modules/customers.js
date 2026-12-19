import { Router } from "express"
import crypto from "node:crypto"
import { z } from "zod"
import { prisma } from "../db.js"
import { authenticate, staffOnly } from "../middleware/auth.js"
import { validate } from "../middleware/validate.js"
import { AppError, conflict, forbidden, notFound } from "../utils/errors.js"
import { normalizePhone } from "../utils/phone.js"
import { customerOut, statusOut, subscriptionOut } from "../utils/serialize.js"
import { logActivity } from "../utils/activity.js"
import { hashPassword } from "./auth.js"
import { DAY_MS, dayKey } from "../utils/time.js"

const router = Router()
router.use(authenticate, staffOnly)

const TEMP_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789" // 0/O, 1/I/L kabi chalkash belgilarsiz
export const tempPassword = () => Array.from({ length: 8 }, () => TEMP_ALPHABET[crypto.randomInt(TEMP_ALPHABET.length)]).join("") // 8 belgi, bir marta ko'rsatiladi
export const TEMP_PASSWORD_HOURS = 24
export const tempExpiry = () => new Date(Date.now() + TEMP_PASSWORD_HOURS * 3600 * 1000)

export const phoneField = z.string().trim().transform((v, ctx) => {
  const p = normalizePhone(v)
  if (!p) ctx.addIssue({ code: "custom", message: "Telefon raqami noto'g'ri (masalan +998 90 123 45 67)" })
  return p
})

const idParams = z.object({ id: z.string().min(1) })
const STATUSES = { active: "ACTIVE", inactive: "INACTIVE", frozen: "FROZEN", blocked: "BLOCKED" }

// Bitta mijoz qatori: frontend Customers sahifasi kutgan ma'lumot (abonementlar + tashrif xulosasi)
const row = (u, counts, showPrice, gifts) => ({
  customer: customerOut(u),
  gifts_today: gifts?.get(u.id) ?? { given: 0, received: 0 }, // bugungi hadiyalar: ro'yxatda belgi chiqadi
  abonements: u.subscriptions.map((s) => subscriptionOut(s, { showPrice })),
  visits_total: counts.get(u.id)?.count ?? 0,
  last_visit_at: u.visits[0]?.createdAt ?? null,
  recent_visits: u.visits.map((v) => ({ id: v.id, created_at: v.createdAt })),
})

const include = {
  subscriptions: { orderBy: { createdAt: "desc" } },
  visits: { orderBy: { createdAt: "desc" }, take: 8 },
}

async function visitCounts(userIds) {
  const groups = await prisma.visit.groupBy({ by: ["userId"], where: userIds ? { userId: { in: userIds } } : undefined, _count: { _all: true } })
  return new Map(groups.map((g) => [g.userId, { count: g._count._all }]))
}

// Bugun kim nechta hadiya qilgan/olgan (Toshkent kuni bo'yicha)
async function giftCounts() {
  const day = dayKey()
  const [given, received] = await Promise.all([
    prisma.gift.groupBy({ by: ["fromUserId"], where: { dayKey: day }, _count: { _all: true } }),
    prisma.gift.groupBy({ by: ["toUserId"], where: { dayKey: day }, _count: { _all: true } }),
  ])
  const map = new Map()
  given.forEach((g) => map.set(g.fromUserId, { given: g._count._all, received: 0 }))
  received.forEach((g) => map.set(g.toUserId, { given: map.get(g.toUserId)?.given ?? 0, received: g._count._all }))
  return map
}

/* GET /customers: hamma mijozlar (N+1 yo'q: 3 ta so'rov). Mijozlar yuzlab bo'lsa keyin sahifalash qo'shiladi. */
router.get("/", async (req, res) => {
  const [users, counts, gifts] = await Promise.all([
    prisma.user.findMany({ where: { role: "CUSTOMER" }, include, orderBy: { createdAt: "desc" } }),
    visitCounts(),
    giftCounts(),
  ])
  res.json(users.map((u) => row(u, counts, req.user.role === "OWNER", gifts)))
})

router.get("/:id", validate({ params: idParams }), async (req, res) => {
  const u = await prisma.user.findFirst({ where: { id: req.valid.params.id, role: "CUSTOMER" }, include })
  if (!u) throw notFound("Mijoz topilmadi")
  res.json(row(u, await visitCounts([u.id]), req.user.role === "OWNER", await giftCounts()))
})

// Avvaldan zalda bor mijoz: ega hozirgi abonement holatini qo'lda kiritadi (necha marta kelgan, necha marta qoldi, necha kun qoldi)
const existingSchema = z.object({
  plan_id: z.string().min(1),
  visit_used: z.number().int().min(0).max(1000),
  visit_left: z.number().int().min(1).max(1000),
  days_left: z.number().int().min(1).max(730),
})

/* POST /customers: yangi mijoz. Kod avtomatik (001, 002...), vaqtinchalik parol javobda BIR MARTA qaytadi.
   existing berilsa (faqat ega): mijoz bilan birga uning hozirgi abonementi ham yaratiladi (imported=true: pul olinmaydi, daromadga kirmaydi). */
router.post(
  "/",
  validate({ body: z.object({ full_name: z.string().trim().min(2).max(80), phone_number: phoneField, existing: existingSchema.optional() }) }),
  async (req, res) => {
    const { full_name, phone_number, existing } = req.valid.body
    if (existing && req.user.role !== "OWNER") throw forbidden("Avvaldan bor mijozni faqat zal egasi qo'sha oladi")
    if (await prisma.user.findUnique({ where: { phone: phone_number } })) throw conflict("Bu telefon raqami bilan mijoz bor")

    let plan = null
    if (existing) {
      plan = await prisma.plan.findUnique({ where: { id: existing.plan_id } }) // arxivdagi turni ham tanlash mumkin: eski mijozda shunday abonement bo'lishi mumkin
      if (!plan) throw new AppError(400, "BAD_PLAN", "Bunday abonement turi yo'q")
    }

    const password = tempPassword()
    const passwordHash = await hashPassword(password)

    const { user, sub } = await prisma.$transaction(async (tx) => {
      const counter = await tx.counter.upsert({
        where: { name: "customer_code" },
        update: { value: { increment: 1 } },
        create: { name: "customer_code", value: 1 },
      })
      const user = await tx.user.create({
        data: { role: "CUSTOMER", fullName: full_name, phone: phone_number, code: String(counter.value).padStart(3, "0"), passwordHash, mustChangePassword: true, tempPasswordExpiresAt: tempExpiry() },
      })
      let sub = null
      if (existing) {
        const now = new Date()
        const endDate = new Date(now.getTime() + existing.days_left * DAY_MS) // daysLeftOf shu sonni qaytaradi
        const startDate = new Date(Math.min(now.getTime(), endDate.getTime() - plan.validDays * DAY_MS))
        sub = await tx.subscription.create({
          data: {
            userId: user.id,
            planId: plan.id,
            startDate,
            endDate,
            price: 0,
            visitTotal: existing.visit_used + existing.visit_left,
            visitUsed: existing.visit_used,
            soldById: req.user.id,
            imported: true,
          },
        })
      }
      return { user, sub }
    })
    await logActivity({
      type: "CUSTOMER_ADDED",
      actorId: req.user.id,
      customerId: user.id,
      data: sub ? { existing: true, plan: plan.name, visitUsed: sub.visitUsed, visitTotal: sub.visitTotal, endDate: sub.endDate.toISOString() } : {},
    })
    res.status(201).json({
      ...customerOut(user),
      temporary_password: password,
      ...(sub ? { abonement: subscriptionOut(sub, { showPrice: true }) } : {}),
    })
  },
)

/* PATCH /customers/:id/status: bloklash / faollashtirish. Bloklangan mijoz tokeni darhol ishlamay qoladi (auth middleware bazadan tekshiradi). */
router.patch(
  "/:id/status",
  validate({ params: idParams, body: z.object({ status: z.enum(["active", "inactive", "frozen", "blocked"]) }) }),
  async (req, res) => {
    const found = await prisma.user.findFirst({ where: { id: req.valid.params.id, role: "CUSTOMER" } })
    if (!found) throw notFound("Mijoz topilmadi")
    const user = await prisma.user.update({ where: { id: found.id }, data: { status: STATUSES[req.valid.body.status] } })
    if (user.status !== found.status) {
      await logActivity({ type: "CUSTOMER_STATUS_CHANGED", actorId: req.user.id, customerId: user.id, data: { from: statusOut(found.status), to: statusOut(user.status) } })
    }
    res.json(customerOut(user))
  },
)

/* POST /customers/:id/telegram/unlink: noto'g'ri odam bog'langan yoki mijoz telefonini yo'qotgan bo'lsa.
   Bog'lanish ham, "raqam tasdiqlangan" belgisi ham olib tashlanadi (tasdiqlash o'sha Telegram akkauntga tegishli edi). */
router.post("/:id/telegram/unlink", validate({ params: idParams }), async (req, res) => {
  const found = await prisma.user.findFirst({ where: { id: req.valid.params.id, role: "CUSTOMER" } })
  if (!found) throw notFound("Mijoz topilmadi")
  await prisma.user.update({ where: { id: found.id }, data: { telegramId: null, telegramLinkedAt: null, phoneVerifiedAt: null } })
  await prisma.refreshToken.updateMany({ where: { userId: found.id, revokedAt: null }, data: { revokedAt: new Date() } })
  res.status(204).end()
})

/* POST /customers/:id/reset-password: "Parolni unutdim" (Login sahifasida administratorga ayting deyilgan) */
router.post("/:id/reset-password", validate({ params: idParams }), async (req, res) => {
  const found = await prisma.user.findFirst({ where: { id: req.valid.params.id, role: "CUSTOMER" } })
  if (!found) throw notFound("Mijoz topilmadi")
  const password = tempPassword()
  await prisma.user.update({
    where: { id: found.id },
    data: { passwordHash: await hashPassword(password), mustChangePassword: true, tempPasswordExpiresAt: tempExpiry(), failedLogins: 0, lockedUntil: null, telegramId: null, telegramLinkedAt: null },
  })
  await prisma.refreshToken.updateMany({ where: { userId: found.id, revokedAt: null }, data: { revokedAt: new Date() } })
  res.json({ temporary_password: password })
})

/* PATCH /customers/:id: ism va telefonni tahrirlash. Kod (code) o'zgarmaydi.
   Telefon o'zgarsa: yangi raqam band emasligi tekshiriladi, "raqam tasdiqlangan" belgisi va Telegram bog'lanishi olib tashlanadi
   (ular eski raqamga tegishli edi), mijozning sessiyalari bekor qilinadi. */
const editSchema = z
  .object({ full_name: z.string().trim().min(2).max(80).optional(), phone_number: phoneField.optional() })
  .refine((b) => b.full_name !== undefined || b.phone_number !== undefined, { message: "O'zgartirish uchun ma'lumot yuborilmadi" })

router.patch("/:id", validate({ params: idParams, body: editSchema }), async (req, res) => {
  const found = await prisma.user.findFirst({ where: { id: req.valid.params.id, role: "CUSTOMER" } })
  if (!found) throw notFound("Mijoz topilmadi")
  const { full_name, phone_number } = req.valid.body

  const data = {}
  const changes = {}
  if (full_name !== undefined && full_name !== found.fullName) {
    data.fullName = full_name
    changes.fullName = { from: found.fullName, to: full_name }
  }
  const phoneChanged = phone_number !== undefined && phone_number !== found.phone
  if (phoneChanged) {
    if (await prisma.user.findUnique({ where: { phone: phone_number } })) throw conflict("Bu telefon raqami bilan mijoz bor")
    Object.assign(data, { phone: phone_number, phoneVerifiedAt: null, telegramId: null, telegramLinkedAt: null })
    changes.phone = { from: found.phone, to: phone_number }
  }
  if (!Object.keys(data).length) return res.json(customerOut(found)) // o'zgarish yo'q

  let user
  try {
    user = await prisma.user.update({ where: { id: found.id }, data })
  } catch (e) {
    if (e?.code === "P2002") throw conflict("Bu telefon raqami bilan mijoz bor") // ikki so'rov bir vaqtda kelgan holat
    throw e
  }
  if (phoneChanged) {
    await prisma.refreshToken.updateMany({ where: { userId: found.id, revokedAt: null }, data: { revokedAt: new Date() } })
  }
  await logActivity({ type: "CUSTOMER_UPDATED", actorId: req.user.id, customerId: user.id, data: changes })
  res.json(customerOut(user))
})

/* DELETE /customers/:id: faqat ega, faqat tarixi yo'q mijoz (xato kiritilgan). Abonement yoki tashrifi bor mijozni o'chirib bo'lmaydi:
   daromad hisobotlari buziladi, bunday mijoz bloklanadi. Faoliyat yozuvlari (Activity) o'chmaydi: mijozga bog'lanishi uzilib, saqlanadi. */
router.delete("/:id", validate({ params: idParams }), async (req, res) => {
  if (req.user.role !== "OWNER") throw forbidden("Mijozni faqat zal egasi o'chira oladi")
  const found = await prisma.user.findFirst({ where: { id: req.valid.params.id, role: "CUSTOMER" } })
  if (!found) throw notFound("Mijoz topilmadi")

  const HAS_HISTORY = "Abonementi yoki tashrifi bor mijozni o'chirib bo'lmaydi. Uni bloklang."
  try {
    await prisma.$transaction(async (tx) => {
      const [subs, visits] = await Promise.all([
        tx.subscription.count({ where: { userId: found.id } }),
        tx.visit.count({ where: { userId: found.id } }),
      ])
      if (subs || visits) throw conflict(HAS_HISTORY)
      await tx.refreshToken.deleteMany({ where: { userId: found.id } })
      await tx.phoneVerification.deleteMany({ where: { userId: found.id } })
      await tx.activity.updateMany({ where: { customerId: found.id }, data: { customerId: null } })
      await tx.activity.updateMany({ where: { actorId: found.id }, data: { actorId: null } })
      await tx.user.delete({ where: { id: found.id } })
    })
  } catch (e) {
    if (e?.code === "P2003") throw conflict(HAS_HISTORY) // tekshiruvdan keyin abonement qo'shilib qolgan holat
    throw e
  }
  await logActivity({ type: "CUSTOMER_DELETED", actorId: req.user.id, customerId: null, data: { fullName: found.fullName, code: found.code, phone: found.phone } })
  res.status(204).end()
})

export default router