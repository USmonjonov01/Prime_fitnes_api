// Abonement narxi va chegirmasi. Chegirma narxi va tugash vaqti bilan saqlanadi: vaqti o'tgach o'zi o'chadi (cron kerak emas).
// Asl narx (price) o'zgarmaydi; sotuv narxi (effective) shu fayl orqali hisoblanadi.

// Hozir amal qilayotgan chegirma yoki null
export const activeDiscount = (plan, now = new Date()) => {
  if (plan.discountPrice == null || !plan.discountUntil) return null
  if (plan.discountUntil <= now || plan.discountPrice >= plan.price) return null
  const amountOff = plan.price - plan.discountPrice
  return {
    price: plan.discountPrice,
    amount_off: amountOff,
    percent: Math.round((amountOff / plan.price) * 1000) / 10, // 12.5
    until: plan.discountUntil,
  }
}

// Mijoz haqiqatda to'laydigan narx (sotuvda shu ishlatiladi)
export const effectivePrice = (plan, now = new Date()) => activeDiscount(plan, now)?.price ?? plan.price

// Frontendga ketadigan ko'rinish. manage=true: ega uchun (nofaol, tugagan chegirma va sotilgan soni ham ko'rinadi)
export const planOut = (p, now = new Date(), manage = false) => {
  const discount = activeDiscount(p, now)
  const out = {
    id: p.id,
    name: p.name,
    months: p.months,
    price: p.price,
    effective_price: discount?.price ?? p.price,
    discount,
    note: p.note ?? null,
    includes: p.includes ?? [],
    featured: p.featured ?? false,
    visit_total: p.visitTotal,
    valid_days: p.validDays,
    active: p.active,
    sort_order: p.sortOrder,
  }
  if (manage) {
    out.sold_count = p._count?.subscriptions ?? 0
    out.discount_ended = Boolean(!discount && p.discountUntil) // chegirma qo'yilgan edi, muddati tugagan
  }
  return out
}