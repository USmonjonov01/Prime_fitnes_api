import crypto from "node:crypto"
import { Router } from "express"
import { z } from "zod"
import { prisma } from "../db.js"
import { authenticate, ownerOnly, staffOnly } from "../middleware/auth.js"
import { validate } from "../middleware/validate.js"
import { badRequest, notFound } from "../utils/errors.js"
import { dayKey, endOfDay } from "../utils/time.js"
import { planOut } from "../utils/planPricing.js"

const router = Router()

const MAX_PRICE = 100_000_000
const idParams = z.object({ id: z.string().min(1) })
const text = (max) => z.string().trim().min(1).max(max)

const fields = {
  name: text(60),
  price: z.number().int().min(1000).max(MAX_PRICE),
  visit_total: z.number().int().min(1).max(1000),
  valid_days: z.number().int().min(1).max(1000),
  note: z.string().trim().max(120).nullable(),
  includes: z.array(text(120)).max(10),
  featured: z.boolean(),
}

const withCount = { _count: { select: { subscriptions: true } } }
const manageOut = (plan) => planOut(plan, new Date(), true)

const getPlan = async (id) => {
  const plan = await prisma.plan.findUnique({ where: { id }, include: withCount })
  if (!plan) throw notFound("Abonement topilmadi")
  return plan
}

// "Tavsiya etiladi" belgisi bitta abonementda turadi
const clearFeatured = (exceptId) => prisma.plan.updateMany({ where: { featured: true, id: { not: exceptId } }, data: { featured: false } })

/* GET /plans: ochiq (Home, Services, About, Compare). Faqat faol abonementlar va amaldagi chegirmalar. */
router.get("/", async (_req, res) => {
  const plans = await prisma.plan.findMany({ where: { active: true }, orderBy: { sortOrder: "asc" } })
  const now = new Date()
  res.json(plans.map((p) => planOut(p, now)))
})

/* GET /plans/manage: xodim va ega (faqat o'qish). Nofaol (arxivdagi) abonementlar, sotilgan soni va tugagan chegirmalar ham bor. */
router.get("/manage", authenticate, staffOnly, async (_req, res) => {
  const plans = await prisma.plan.findMany({ orderBy: { sortOrder: "asc" }, include: withCount })
  res.json(plans.map(manageOut))
})

/* POST /plans: yangi abonement (faqat ega). months: null bo'lsa bir kunlik. */
router.post(
  "/",
  authenticate,
  ownerOnly,
  validate({
    body: z.object({
      name: fields.name,
      months: z.number().int().min(1).max(36).nullable(),
      price: fields.price,
      visit_total: fields.visit_total,
      valid_days: fields.valid_days,
      note: fields.note.optional(),
      includes: fields.includes.default([]),
      featured: fields.featured.default(false),
    }).strict(),
  }),
  async (req, res) => {
    const b = req.valid.body
    const last = await prisma.plan.findFirst({ orderBy: { sortOrder: "desc" } })
    const id = `p_${crypto.randomBytes(4).toString("hex")}`
    if (b.featured) await clearFeatured(id)
    const plan = await prisma.plan.create({
      data: {
        id,
        name: b.name,
        months: b.months,
        price: b.price,
        visitTotal: b.visit_total,
        validDays: b.valid_days,
        note: b.note ?? null,
        includes: b.includes,
        featured: b.featured,
        sortOrder: (last?.sortOrder ?? 0) + 1,
      },
    })
    res.status(201).json(manageOut(await getPlan(plan.id)))
  },
)

/* PATCH /plans/:id: ega nomi, narxi, qoidalari yoki matnini o'zgartiradi. Sotilgan abonementlarga ta'sir qilmaydi (ular nusxa saqlaydi). */
router.patch(
  "/:id",
  authenticate,
  ownerOnly,
  validate({
    params: idParams,
    body: z.object({
      name: fields.name,
      price: fields.price,
      visit_total: fields.visit_total,
      valid_days: fields.valid_days,
      note: fields.note,
      includes: fields.includes,
      featured: fields.featured,
      active: z.boolean(),
      sort_order: z.number().int().min(0).max(1000),
    }).partial().strict(),
  }),
  async (req, res) => {
    const { id } = req.valid.params
    const b = req.valid.body
    const current = await getPlan(id)
    // Narx tushib, chegirma narxi asl narxdan katta qolib ketmasin
    if (b.price !== undefined && current.discountPrice != null && current.discountPrice >= b.price) {
      throw badRequest("Chegirma narxi yangi narxdan past bo'lishi kerak. Avval chegirmani olib tashlang.", "DISCOUNT_CONFLICT")
    }
    if (b.featured) await clearFeatured(id)
    await prisma.plan.update({
      where: { id },
      data: {
        name: b.name,
        price: b.price,
        visitTotal: b.visit_total,
        validDays: b.valid_days,
        note: b.note,
        includes: b.includes,
        featured: b.featured,
        active: b.active,
        sortOrder: b.sort_order,
      },
    })
    res.json(manageOut(await getPlan(id)))
  },
)

/* DELETE /plans/:id: sotilmagan abonement butunlay o'chadi. Sotilgani bo'lsa tarix buzilmasligi uchun arxivga o'tadi (nofaol). */
router.delete("/:id", authenticate, ownerOnly, validate({ params: idParams }), async (req, res) => {
  const plan = await getPlan(req.valid.params.id)
  if (plan._count.subscriptions === 0) {
    await prisma.plan.delete({ where: { id: plan.id } })
    return res.json({ id: plan.id, result: "deleted" })
  }
  await prisma.plan.update({ where: { id: plan.id }, data: { active: false, featured: false } })
  res.json({ id: plan.id, result: "archived" })
})

/* PUT /plans/:id/discount { amount_off, until }: chegirma. amount_off asl narxdan necha so'm kamayishi, until oxirgi kun (shu kun oxirigacha amal qiladi). */
router.put(
  "/:id/discount",
  authenticate,
  ownerOnly,
  validate({
    params: idParams,
    body: z.object({
      amount_off: z.number().int().min(1).max(MAX_PRICE),
      until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Sana YYYY-MM-DD ko'rinishida bo'lsin"),
    }).strict(),
  }),
  async (req, res) => {
    const { id } = req.valid.params
    const { amount_off, until } = req.valid.body
    const plan = await getPlan(id)
    if (!plan.active) throw badRequest("Arxivdagi abonementga chegirma qo'yib bo'lmaydi", "PLAN_INACTIVE")
    if (amount_off >= plan.price) throw badRequest("Chegirma abonement narxidan kam bo'lishi kerak", "BAD_DISCOUNT")

    const end = new Date(`${until}T12:00:00+05:00`) // Toshkent vaqti bilan shu kun
    if (Number.isNaN(end.getTime()) || dayKey(end) !== until) throw badRequest("Sana noto'g'ri", "BAD_DATE")
    const now = new Date()
    if (until < dayKey(now)) throw badRequest("Chegirma tugash sanasi o'tib ketgan", "BAD_DATE")
    if (end.getTime() - now.getTime() > 366 * 24 * 60 * 60 * 1000) throw badRequest("Chegirma muddati bir yildan oshmasin", "BAD_DATE")

    await prisma.plan.update({ where: { id }, data: { discountPrice: plan.price - amount_off, discountUntil: endOfDay(end) } })
    res.json(manageOut(await getPlan(id)))
  },
)

/* DELETE /plans/:id/discount: chegirmani muddatidan oldin olib tashlaydi */
router.delete("/:id/discount", authenticate, ownerOnly, validate({ params: idParams }), async (req, res) => {
  const { id } = req.valid.params
  await getPlan(id)
  await prisma.plan.update({ where: { id }, data: { discountPrice: null, discountUntil: null } })
  res.json(manageOut(await getPlan(id)))
})

export default router