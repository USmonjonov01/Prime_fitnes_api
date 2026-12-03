import QRCode from "qrcode"
import { createCheckinToken, QR_TTL_SEC } from "./checkinToken.js"
import { normalizePhone } from "./phone.js"
import { daysLeftOf, stateOf, visitsLeftOf } from "./subscription.js"
import { dateOf, timeOf } from "./uz.js"

/* ------------------------------------------------------------------------------------------
   TELEGRAM BOT (mijozlar va xodimlar uchun).

   Raqamni tasdiqlash: mijoz botda "Raqamni yuborish" tugmasini bosadi. Telegram o'zi tekshirgan raqamni yuboradi,
   biz uni zaldagi ro'yxatdagi raqam bilan solishtiramiz. Shunda: 1) raqam haqiqatan shu odamniki (phoneVerifiedAt),
   2) uning Telegram akkaunti tizim foydalanuvchisiga bog'lanadi (telegramId): mini ilovada parolsiz kiradi.

   Mijoz botda: holat, abonement, tashriflar tarixi, QR kod. Xodim va ega: faqat mini ilova (boshqaruv paneli).
   Tasdiqlanmagan raqam hech narsani bloklamaydi, faqat belgi bo'lib turadi.

   Bu fayl bazaga va tarmoqqa o'zi ulanmaydi: prisma va tg (Bot API mijozi) tashqaridan beriladi. Sinash shu sabab oson.
------------------------------------------------------------------------------------------ */

const esc = (value) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const BTN = { status: "📋 Holatim", plan: "🎫 Abonement", visits: "🕘 Tashriflar", qr: "🔳 QR kod", app: "📱 Mini ilova", panel: "🖥 Panelni ochish" }
const ACCOUNT = { ACTIVE: "✅ Faol", INACTIVE: "💤 Nofaol", FROZEN: "❄️ Muzlatilgan", BLOCKED: "⛔ Bloklangan" }
const PLAN_STATE = { active: "✅ Faol", finished: "⛔ Tashriflar tugagan", expired: "⛔ Muddati tugagan", cancelled: "⛔ Bekor qilingan" }

// Buyruqlar ham matn tugmalari ham bir xil ishlaydi
const ROUTES = {
  [BTN.status]: "status", "/holat": "status",
  [BTN.plan]: "plan", "/abonement": "plan",
  [BTN.visits]: "visits", "/tashriflar": "visits",
  [BTN.qr]: "qr", "/qr": "qr",
}

const LIMIT_PER_MIN = 30 // bir foydalanuvchi daqiqasiga ko'pi bilan 30 xabar: zanjirli so'rovlar bazani qiynamasin

export const defaultQr = (text) => QRCode.toBuffer(text, { type: "png", errorCorrectionLevel: "M", margin: 4, scale: 8 })

export function createBot({ prisma, tg, miniAppUrl = "", now = () => new Date(), makeQr = defaultQr }) {
  const webApp = miniAppUrl.startsWith("https://") ? { url: miniAppUrl } : null // Telegram mini ilovaga faqat HTTPS qabul qiladi
  const hits = new Map()

  const throttled = (id) => {
    const t = now().getTime()
    const entry = hits.get(id)
    if (!entry || entry.resetAt <= t) {
      if (hits.size > 5000) hits.clear()
      hits.set(id, { count: 1, resetAt: t + 60000 })
      return false
    }
    entry.count += 1
    return entry.count > LIMIT_PER_MIN
  }

  const send = (chatId, text, extra = {}) =>
    tg.call("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra })

  /* ------------------------------ Klaviaturalar ------------------------------ */

  const contactKeyboard = {
    keyboard: [[{ text: "📱 Raqamni yuborish", request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  }

  const menuFor = (user) => {
    if (user.role !== "CUSTOMER") {
      return { keyboard: webApp ? [[{ text: BTN.panel, web_app: webApp }]] : [[{ text: "/menu" }]], resize_keyboard: true, is_persistent: true }
    }
    const rows = [[{ text: BTN.status }, { text: BTN.plan }], [{ text: BTN.visits }, { text: BTN.qr }]]
    if (webApp) rows.push([{ text: BTN.app, web_app: webApp }])
    return { keyboard: rows, resize_keyboard: true, is_persistent: true }
  }

  const askContact = (chatId) =>
    send(chatId,
      "Assalomu alaykum! 👋 <b>Gym Prime Fit</b> botiga xush kelibsiz.\n\n" +
      "Raqamingizni tasdiqlash va abonementingizni ko'rish uchun pastdagi <b>«Raqamni yuborish»</b> tugmasini bosing. " +
      "Raqam zalda ro'yxatdan o'tgan raqamingiz bilan bir xil bo'lishi kerak.",
      { reply_markup: contactKeyboard })

  /* ------------------------------ Matnlar ------------------------------ */

  const pickCurrent = (subs, at) =>
    subs.filter((s) => stateOf(s, at) === "active").sort((a, b) => a.endDate - b.endDate)[0] ?? subs[0] ?? null

  const planText = (subs, at) => {
    const s = pickCurrent(subs, at)
    if (!s) return "🎫 Hozircha abonementingiz yo'q. Zalda administratorga murojaat qiling."
    const state = stateOf(s, at)
    const lines = [`🎫 <b>${esc(s.plan?.name ?? "Abonement")}</b>`, `Holat: ${PLAN_STATE[state]}`, `Tashriflar: ${s.visitUsed} / ${s.visitTotal} ishlatilgan (${visitsLeftOf(s)} ta qoldi)`]
    lines.push(state === "active" ? `Muddat: ${dateOf(s.endDate)} gacha (${daysLeftOf(s, at)} kun qoldi)` : `Muddat: ${dateOf(s.endDate)}`)
    return lines.join("\n")
  }

  const statusText = (user, subs, at) =>
    [
      `👤 <b>${esc(user.fullName)}</b>`,
      user.code ? `Mijoz kodi: <code>${esc(user.code)}</code>` : null,
      `Telefon: ${esc(user.phone)} ${user.phoneVerifiedAt ? "✅ tasdiqlangan" : "⚠️ tasdiqlanmagan"}`,
      `Hisob: ${ACCOUNT[user.status] ?? user.status}`,
      "",
      planText(subs, at),
    ].filter((line) => line !== null).join("\n")

  /* ------------------------------ Harakatlar ------------------------------ */

  const showStatus = async (chatId, user) => {
    const subs = await prisma.subscription.findMany({ where: { userId: user.id }, include: { plan: { select: { name: true } } }, orderBy: { createdAt: "desc" } })
    return send(chatId, statusText(user, subs, now()))
  }

  const showPlan = async (chatId, user) => {
    const subs = await prisma.subscription.findMany({ where: { userId: user.id }, include: { plan: { select: { name: true } } }, orderBy: { createdAt: "desc" } })
    return send(chatId, planText(subs, now()))
  }

  const showVisits = async (chatId, user) => {
    const [visits, total] = await Promise.all([
      prisma.visit.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 10 }),
      prisma.visit.count({ where: { userId: user.id } }),
    ])
    if (!visits.length) return send(chatId, "🕘 Hali tashrif belgilanmagan.")
    const lines = visits.map((v) => `• ${dateOf(v.createdAt)}, ${timeOf(v.createdAt)}`)
    return send(chatId, `🕘 <b>So'nggi tashriflar</b>\n${lines.join("\n")}\n\nJami: ${total} ta tashrif`)
  }

  // QR faqat faol abonement bo'lsa beriladi. Kod 45 soniyada eskiradi, "Yangilash" yangisini beradi.
  const qrReplyMarkup = () => ({
    inline_keyboard: [[{ text: "🔄 Yangilash", callback_data: "qr" }], ...(webApp ? [[{ text: "📱 Mini ilovada ochish", web_app: webApp }]] : [])],
  })
  const qrCaption = () => `🔳 <b>Kirish QR kodi</b>\nZalga kirganda administratorga ko'rsating. Kod ${QR_TTL_SEC} soniya amal qiladi: eskirsa «Yangilash» ni bosing.`

  const hasActivePlan = async (user) => {
    const subs = await prisma.subscription.findMany({ where: { userId: user.id } })
    return subs.some((s) => stateOf(s, now()) === "active")
  }

  const newQr = async (user) => makeQr(createCheckinToken(user.id, now().getTime()).token)

  const showQr = async (chatId, user) => {
    if (!(await hasActivePlan(user))) return send(chatId, "🔳 QR kod faqat faol abonement bo'lganda beriladi. Abonementingizni zalda faollashtiring.")
    return tg.sendPhoto(chatId, await newQr(user), { caption: qrCaption(), reply_markup: qrReplyMarkup() })
  }

  /* ------------------------------ Raqamni tasdiqlash ------------------------------ */

  const handleContact = async (msg) => {
    const chatId = msg.chat.id
    const fromId = String(msg.from.id)
    const contact = msg.contact

    // Boshqa odamning kontaktini yuborib bo'lmaydi: faqat o'zining raqami (tugma orqali) qabul qilinadi
    if (String(contact.user_id ?? "") !== fromId) {
      return send(chatId, "Iltimos, faqat o'zingizning raqamingizni yuboring: pastdagi <b>«Raqamni yuborish»</b> tugmasidan foydalaning.", { reply_markup: contactKeyboard })
    }

    const phone = normalizePhone(contact.phone_number)
    if (!phone) return send(chatId, "Hozircha faqat O'zbekiston raqamlari (+998) qabul qilinadi.")

    const user = await prisma.user.findUnique({ where: { phone } })
    if (!user) {
      return send(chatId, "Bu raqam bilan zalda ro'yxatdan o'tgan mijoz topilmadi. Administratorga raqamingizni aytib, ro'yxatga qo'shilganini tekshirtiring, keyin /start ni bosing.")
    }
    if (user.status !== "ACTIVE") return send(chatId, "Hisobingiz hozir faol emas. Zalda administratorga murojaat qiling.")

    const at = now()
    const wasVerified = Boolean(user.phoneVerifiedAt) // tranzaksiyadan OLDIN: keyin o'zgarib ketadi
    const linked = await prisma.$transaction(async (tx) => {
      // Bir Telegram akkaunt bitta foydalanuvchiga bog'lanadi: eski bog'lanish bo'lsa olib tashlanadi
      await tx.user.updateMany({ where: { telegramId: fromId, NOT: { id: user.id } }, data: { telegramId: null, telegramLinkedAt: null } })
      return tx.user.update({
        where: { id: user.id },
        data: { telegramId: fromId, telegramLinkedAt: at, phoneVerifiedAt: user.phoneVerifiedAt ?? at },
      })
    })

    // Xodimlar lentada ko'rsin: "mijoz raqamini tasdiqladi". Faqat birinchi tasdiqlashda (qayta bog'lashda shovqin bo'lmasin)
    if (!wasVerified) {
      try {
        await prisma.activity.create({ data: { type: "PHONE_VERIFIED", customerId: linked.id, data: { via: "telegram" } } })
      } catch (err) {
        console.error("[telegram] voqea yozilmadi:", err?.message ?? err)
      }
    }

    const first = esc(linked.fullName.split(" ")[0])
    const tail = linked.role === "CUSTOMER"
      ? "Pastdagi tugmalar orqali abonement, tashriflar va QR kodingizni ko'ring."
      : "Boshqaruv paneli «Panelni ochish» tugmasida."
    return send(chatId, `✅ Raqamingiz tasdiqlandi, ${first}!\n${tail}`, { reply_markup: menuFor(linked) })
  }

  /* ------------------------------ Xabarlar ------------------------------ */

  const handleMessage = async (msg) => {
    if (msg.chat?.type !== "private" || !msg.from || msg.from.is_bot) return
    const chatId = msg.chat.id
    const fromId = String(msg.from.id)
    if (throttled(fromId)) return

    if (msg.contact) return handleContact(msg)

    const user = await prisma.user.findUnique({ where: { telegramId: fromId } })
    if (!user) return askContact(chatId)

    if (user.status !== "ACTIVE") return send(chatId, "Hisobingiz hozir faol emas. Zalda administratorga murojaat qiling.")

    const text = (msg.text ?? "").trim()
    if (user.role !== "CUSTOMER") {
      return send(chatId, webApp ? "Boshqaruv paneli mini ilovada: pastdagi «Panelni ochish» tugmasini bosing." : "Mini ilova hali sozlanmagan.", { reply_markup: menuFor(user) })
    }

    switch (ROUTES[text]) {
      case "status": return showStatus(chatId, user)
      case "plan": return showPlan(chatId, user)
      case "visits": return showVisits(chatId, user)
      case "qr": return showQr(chatId, user)
      default:
        return send(chatId, `Salom, ${esc(user.fullName.split(" ")[0])}! Kerakli bo'limni tanlang:`, { reply_markup: menuFor(user) })
    }
  }

  /* ------------------------------ Tugma bosilganda (QR yangilash) ------------------------------ */

  const handleCallback = async (query) => {
    const answer = (text) => tg.call("answerCallbackQuery", { callback_query_id: query.id, ...(text ? { text, show_alert: false } : {}) })
    const fromId = String(query.from.id)
    if (query.data !== "qr" || !query.message || throttled(fromId)) return answer()

    const user = await prisma.user.findUnique({ where: { telegramId: fromId } })
    if (!user || user.status !== "ACTIVE" || user.role !== "CUSTOMER") return answer("Bu amal mavjud emas.")
    if (!(await hasActivePlan(user))) return answer("Abonementingiz faol emas.")

    await tg.editPhoto(query.message.chat.id, query.message.message_id, await newQr(user), { caption: qrCaption(), reply_markup: qrReplyMarkup() })
    return answer("Yangilandi ✅")
  }

  const handleUpdate = async (update) => {
    if (update?.message) return handleMessage(update.message)
    if (update?.callback_query) return handleCallback(update.callback_query)
  }

  return { handleUpdate }
}