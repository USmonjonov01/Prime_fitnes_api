import crypto from "node:crypto"

/* ------------------------------------------------------------------------------------------
   TELEGRAM: Bot API mijozi va mini ilova (initData) imzosini tekshirish.
   Bu fayl bazaga va .env ga tayanmaydi: token va fetch tashqaridan beriladi, shuning uchun sinash oson.
------------------------------------------------------------------------------------------ */

const safeEqual = (a, b) => {
  const x = Buffer.from(String(a ?? ""))
  const y = Buffer.from(String(b ?? ""))
  return x.length === y.length && crypto.timingSafeEqual(x, y)
}
export { safeEqual }

// Bot API mijozi. Xato bo'lsa Error tashlaydi (Telegram bergan sabab bilan).
export function createTelegramClient({ token, fetchImpl = fetch, timeoutMs = 10000 }) {
  const url = (method) => `https://api.telegram.org/bot${token}/${method}`

  const request = async (method, init) => {
    const res = await fetchImpl(url(method), { method: "POST", signal: AbortSignal.timeout(timeoutMs), ...init })
    const data = await res.json().catch(() => ({}))
    if (!data.ok) throw new Error(`Telegram ${method}: ${data.description ?? res.status}`)
    return data.result
  }

  const call = (method, body = {}) =>
    request(method, { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

  const png = (bytes) => new Blob([bytes], { type: "image/png" })
  const markup = (reply_markup) => (reply_markup ? JSON.stringify(reply_markup) : undefined)

  // QR rasmi chatga rasm sifatida yuboriladi (multipart)
  const sendPhoto = (chatId, bytes, { caption, reply_markup } = {}) => {
    const form = new FormData()
    form.append("chat_id", String(chatId))
    form.append("photo", png(bytes), "qr.png")
    if (caption) { form.append("caption", caption); form.append("parse_mode", "HTML") }
    if (reply_markup) form.append("reply_markup", markup(reply_markup))
    return request("sendPhoto", { body: form })
  }

  // "Yangilash" bosilganda shu xabardagi rasm almashadi (yangi chat xabari yozilmaydi)
  const editPhoto = (chatId, messageId, bytes, { caption, reply_markup } = {}) => {
    const form = new FormData()
    form.append("chat_id", String(chatId))
    form.append("message_id", String(messageId))
    form.append("media", JSON.stringify({ type: "photo", media: "attach://qr", caption, parse_mode: "HTML" }))
    form.append("qr", png(bytes), "qr.png")
    if (reply_markup) form.append("reply_markup", markup(reply_markup))
    return request("editMessageMedia", { body: form })
  }

  return { call, sendPhoto, editPhoto }
}

/* Mini ilova (Web App) initData imzosini tekshiradi. Telegram hujjatidagi algoritm:
     secret = HMAC_SHA256(kalit: "WebAppData", matn: bot tokeni)
     hash   = HMAC_SHA256(kalit: secret, matn: "kalit=qiymat" qatorlari (hash dan boshqasi, alifbo tartibida, \n bilan))
   Imzo to'g'ri bo'lsa ma'lumot haqiqatan Telegramdan kelgan: kimdir id sini o'zi yozib yubora olmaydi.
   auth_date eskirgan bo'lsa rad etiladi (o'g'irlangan eski ma'lumot qayta ishlatilmasin). */
export function verifyInitData(initData, token, { maxAgeSec = 24 * 60 * 60, now = Date.now() } = {}) {
  if (typeof initData !== "string" || initData.length < 20 || initData.length > 4096 || !token) return { ok: false, reason: "invalid" }

  const params = new URLSearchParams(initData)
  const hash = params.get("hash")
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return { ok: false, reason: "invalid" }
  params.delete("hash")

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n")

  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest()
  const expected = crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex")
  if (!safeEqual(hash.toLowerCase(), expected)) return { ok: false, reason: "invalid" }

  const authDate = Number(params.get("auth_date"))
  if (!Number.isFinite(authDate) || authDate <= 0) return { ok: false, reason: "invalid" }
  if (now / 1000 - authDate > maxAgeSec) return { ok: false, reason: "expired" }

  let user
  try { user = JSON.parse(params.get("user") ?? "") } catch { return { ok: false, reason: "invalid" } }
  if (!user || (typeof user.id !== "number" && typeof user.id !== "string")) return { ok: false, reason: "invalid" }

  return { ok: true, telegramId: String(user.id), user }
}

// Sinov uchun: Telegram qilganidek initData ni imzolaydi
export function signInitData(fields, token) {
  const params = new URLSearchParams(fields)
  const dataCheckString = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("\n")
  const secret = crypto.createHmac("sha256", "WebAppData").update(token).digest()
  params.set("hash", crypto.createHmac("sha256", secret).update(dataCheckString).digest("hex"))
  return params.toString()
}