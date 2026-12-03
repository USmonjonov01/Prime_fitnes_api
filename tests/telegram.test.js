// Ishga tushirish: node --test tests/
// Bazasiz va Telegram serverisiz: soxta baza va soxta Bot API bilan.
process.env.JWT_ACCESS_SECRET ??= "x".repeat(40)
process.env.DATABASE_URL ??= "postgresql://test"
process.env.DIRECT_URL ??= "postgresql://test"

import test from "node:test"
import assert from "node:assert/strict"

const { createBot, defaultQr } = await import("../src/utils/telegramBot.js")
const { verifyInitData, signInitData } = await import("../src/utils/telegram.js")
const { verifyCheckinToken } = await import("../src/utils/checkinToken.js")

const TOKEN = "123456:TEST_TOKEN"
const NOW = new Date("2026-12-01T10:00:00Z")
const DAY = 86400000

/* ------------------------------ initData ------------------------------ */

const initFor = (id, { age = 0, token = TOKEN } = {}) =>
  signInitData({ auth_date: String(Math.floor(NOW.getTime() / 1000) - age), query_id: "AAH1", user: JSON.stringify({ id, first_name: "Ali" }) }, token)

test("initData: to'g'ri imzo qabul qilinadi", () => {
  const r = verifyInitData(initFor(777), TOKEN, { now: NOW.getTime() })
  assert.equal(r.ok, true)
  assert.equal(r.telegramId, "777")
})

test("initData: o'zgartirilgan, begona tokenli, eskirgan va axlat rad etiladi", () => {
  const good = initFor(777)
  assert.equal(verifyInitData(good.replace("777", "778"), TOKEN, { now: NOW.getTime() }).ok, false) // id o'zgartirildi
  assert.equal(verifyInitData(initFor(777, { token: "999:OTHER" }), TOKEN, { now: NOW.getTime() }).ok, false) // boshqa bot
  assert.equal(verifyInitData(initFor(777, { age: 2 * DAY / 1000 }), TOKEN, { now: NOW.getTime() }).reason, "expired")
  assert.equal(verifyInitData(good.replace(/hash=[0-9a-f]+/, ""), TOKEN, { now: NOW.getTime() }).ok, false) // hash yo'q
  for (const junk of ["", "abc", null, undefined, "hash=" + "0".repeat(64)]) assert.equal(verifyInitData(junk, TOKEN, { now: NOW.getTime() }).ok, false)
})

/* ------------------------------ Soxta baza va Bot API ------------------------------ */

const plan = { name: "1 oylik" }
const mkUser = (o) => ({ id: "u1", role: "CUSTOMER", fullName: "Ali Valiyev", phone: "+998901112233", code: "001", status: "ACTIVE", telegramId: null, telegramLinkedAt: null, phoneVerifiedAt: null, ...o })
const mkSub = (o) => ({ id: "s1", userId: "u1", status: "ACTIVE", visitTotal: 15, visitUsed: 3, endDate: new Date(NOW.getTime() + 20 * DAY), createdAt: new Date(NOW.getTime() - DAY), plan, ...o })

function setup({ users = [], subs = [], visits = [], miniAppUrl = "https://app.example.uz", clock } = {}) {
  const events = []
  const db = {
    users, subs, visits, events,
    user: {
      findUnique: async ({ where }) => users.find((u) => (where.telegramId ? u.telegramId === where.telegramId : u.phone === where.phone)) ?? null,
      updateMany: async ({ where, data }) => {
        const hit = users.filter((u) => u.telegramId === where.telegramId && u.id !== where.NOT.id)
        hit.forEach((u) => Object.assign(u, data))
        return { count: hit.length }
      },
      update: async ({ where, data }) => Object.assign(users.find((u) => u.id === where.id), data),
    },
    subscription: { findMany: async ({ where }) => subs.filter((s) => s.userId === where.userId).sort((a, b) => b.createdAt - a.createdAt) },
    visit: {
      findMany: async ({ where, take }) => visits.filter((v) => v.userId === where.userId).sort((a, b) => b.createdAt - a.createdAt).slice(0, take),
      count: async ({ where }) => visits.filter((v) => v.userId === where.userId).length,
    },
    activity: { create: async ({ data }) => { events.push(data); return data } },
    $transaction: async (fn) => fn(db),
  }
  const sent = []
  const tg = {
    call: async (method, body) => { sent.push({ method, ...body }); return {} },
    sendPhoto: async (chatId, bytes, extra) => { sent.push({ method: "sendPhoto", chat_id: chatId, bytes, ...extra }); return {} },
    editPhoto: async (chatId, messageId, bytes, extra) => { sent.push({ method: "editPhoto", chat_id: chatId, message_id: messageId, bytes, ...extra }); return {} },
  }
  const qrTexts = []
  const bot = createBot({ prisma: db, tg, miniAppUrl, now: clock ?? (() => NOW), makeQr: async (text) => { qrTexts.push(text); return Buffer.from("png") } })
  const say = (text, from = 500, extra = {}) => bot.handleUpdate({ message: { chat: { id: from, type: "private" }, from: { id: from }, text, ...extra } })
  const share = (phone, { from = 500, contactId = from } = {}) => bot.handleUpdate({ message: { chat: { id: from, type: "private" }, from: { id: from }, contact: { phone_number: phone, user_id: contactId } } })
  return { db, sent, say, share, qrTexts, bot, last: () => sent[sent.length - 1] }
}

/* ------------------------------ Raqamni tasdiqlash ------------------------------ */

test("bog'lanmagan foydalanuvchi /start bosganda raqam yuborish tugmasi chiqadi", async () => {
  const t = setup({ users: [mkUser()] })
  await t.say("/start")
  assert.equal(t.last().method, "sendMessage")
  assert.equal(t.last().reply_markup.keyboard[0][0].request_contact, true)
})

test("o'z raqamini yuborsa: raqam tasdiqlanadi va Telegram bog'lanadi", async () => {
  const t = setup({ users: [mkUser()] })
  await t.share("998901112233")
  const u = t.db.users[0]
  assert.equal(u.telegramId, "500")
  assert.equal(u.phoneVerifiedAt.toISOString(), NOW.toISOString())
  assert.match(t.last().text, /tasdiqlandi/)
  assert.ok(t.last().reply_markup.keyboard.flat().some((b) => b.web_app?.url === "https://app.example.uz")) // mini ilova tugmasi
  assert.deepEqual(t.db.events, [{ type: "PHONE_VERIFIED", customerId: "u1", data: { via: "telegram" } }]) // xodimlar lentada ko'radi
})

test("raqam allaqachon tasdiqlangan bo'lsa qayta bog'lashda lentaga takroriy voqea yozilmaydi", async () => {
  const t = setup({ users: [mkUser({ phoneVerifiedAt: NOW })] })
  await t.share("998901112233")
  assert.equal(t.db.users[0].telegramId, "500")
  assert.equal(t.db.events.length, 0)
})

test("voqeani yozib bo'lmasa ham raqam tasdiqlanadi va mijozga javob beriladi", async () => {
  const t = setup({ users: [mkUser()] })
  t.db.activity.create = async () => { throw new Error("db down") }
  const origError = console.error
  console.error = () => {}
  try { await t.share("998901112233") } finally { console.error = origError }
  assert.equal(t.db.users[0].telegramId, "500")
  assert.match(t.last().text, /tasdiqlandi/)
})

test("BOSHQA odamning kontaktini yuborsa: hech narsa o'zgarmaydi", async () => {
  const t = setup({ users: [mkUser()] })
  await t.share("998901112233", { from: 500, contactId: 999 }) // kontakt boshqa Telegram akkauntniki
  assert.equal(t.db.users[0].telegramId, null)
  assert.equal(t.db.users[0].phoneVerifiedAt, null)
  assert.match(t.last().text, /faqat o'zingizning/)
})

test("ro'yxatda yo'q raqam, chet el raqami va bloklangan mijoz rad etiladi", async () => {
  const a = setup({ users: [mkUser()] })
  await a.share("998909998877")
  assert.match(a.last().text, /topilmadi/)
  assert.equal(a.db.users[0].telegramId, null)

  const b = setup({ users: [mkUser()] })
  await b.share("12025550100")
  assert.match(b.last().text, /O'zbekiston/)

  const c = setup({ users: [mkUser({ status: "BLOCKED" })] })
  await c.share("998901112233")
  assert.match(c.last().text, /faol emas/)
  assert.equal(c.db.users[0].telegramId, null)
})

test("Telegram akkaunt boshqa foydalanuvchiga ko'chsa, eski bog'lanish olib tashlanadi", async () => {
  const a = mkUser({ id: "u1", telegramId: "500" })
  const b = mkUser({ id: "u2", phone: "+998907776655", code: "002", fullName: "Vali" })
  const t = setup({ users: [a, b] })
  await t.share("998907776655")
  assert.equal(a.telegramId, null)
  assert.equal(b.telegramId, "500")
})

/* ------------------------------ Mijoz menyusi ------------------------------ */

const linked = (o) => mkUser({ telegramId: "500", telegramLinkedAt: NOW, phoneVerifiedAt: NOW, ...o })

test("Holatim: ism, kod, tasdiqlangan raqam va abonement ko'rinadi; tasdiqlanmagan bo'lsa ogohlantiradi", async () => {
  const t = setup({ users: [linked()], subs: [mkSub()] })
  await t.say("📋 Holatim")
  assert.match(t.last().text, /Ali Valiyev/)
  assert.match(t.last().text, /<code>001<\/code>/)
  assert.match(t.last().text, /tasdiqlangan/)
  assert.match(t.last().text, /12 ta qoldi/)

  const u = setup({ users: [linked({ phoneVerifiedAt: null })], subs: [] })
  await u.say("/holat")
  assert.match(u.last().text, /tasdiqlanmagan/)
  assert.match(u.last().text, /abonementingiz yo'q/)
})

test("Abonement: muddat tugagan va tashriflar tugagan holatlar to'g'ri aytiladi", async () => {
  const expired = setup({ users: [linked()], subs: [mkSub({ endDate: new Date(NOW.getTime() - DAY) })] })
  await expired.say("🎫 Abonement")
  assert.match(expired.last().text, /Muddati tugagan/)

  const finished = setup({ users: [linked()], subs: [mkSub({ visitUsed: 15 })] })
  await finished.say("🎫 Abonement")
  assert.match(finished.last().text, /Tashriflar tugagan/)
})

test("Tashriflar tarixi: oxirgi 10 ta va jami; bo'lsa bo'sh xabar", async () => {
  const visits = Array.from({ length: 12 }, (_, i) => ({ id: "v" + i, userId: "u1", createdAt: new Date(NOW.getTime() - i * DAY) }))
  const t = setup({ users: [linked()], visits })
  await t.say("🕘 Tashriflar")
  assert.equal(t.last().text.split("•").length - 1, 10)
  assert.match(t.last().text, /Jami: 12/)

  const empty = setup({ users: [linked()] })
  await empty.say("/tashriflar")
  assert.match(empty.last().text, /Hali tashrif/)
})

test("QR: faol abonement bo'lsa rasm yuboriladi, ichida shu mijozning haqiqiy kodi bor", async () => {
  const t = setup({ users: [linked()], subs: [mkSub()] })
  await t.say("🔳 QR kod")
  assert.equal(t.last().method, "sendPhoto")
  const check = verifyCheckinToken(t.qrTexts[0], NOW.getTime())
  assert.deepEqual(check, { ok: true, userId: "u1" })
  assert.match(t.last().caption, /45 soniya/)
})

test("QR: abonement faol bo'lmasa rasm berilmaydi", async () => {
  const t = setup({ users: [linked()], subs: [mkSub({ visitUsed: 15 })] })
  await t.say("/qr")
  assert.equal(t.last().method, "sendMessage")
  assert.equal(t.qrTexts.length, 0)
})

test("QR 'Yangilash' tugmasi: faqat bog'langan mijozga yangi rasm beradi", async () => {
  const t = setup({ users: [linked()], subs: [mkSub()] })
  const cb = (from) => ({ callback_query: { id: "cb1", from: { id: from }, data: "qr", message: { message_id: 42, chat: { id: from } } } })
  await t.bot.handleUpdate(cb(500))
  assert.ok(t.sent.some((m) => m.method === "editPhoto" && m.message_id === 42))
  assert.equal(t.qrTexts.length, 1)

  const before = t.qrTexts.length
  await t.bot.handleUpdate(cb(12345)) // begona
  assert.equal(t.qrTexts.length, before)
  assert.match(t.last().text, /mavjud emas/)
})

test("defaultQr haqiqiy PNG rasm beradi", async () => {
  const png = await defaultQr("PF1.test.token")
  assert.equal(png.subarray(0, 4).toString("hex"), "89504e47")
})

/* ------------------------------ Xodim, guruh, tezlik ------------------------------ */

test("xodim va ega uchun faqat mini ilova tugmasi; mijoz buyruqlari ishlamaydi", async () => {
  const t = setup({ users: [linked({ id: "s9", role: "STAFF", fullName: "Xodim" })] })
  await t.say("🔳 QR kod")
  assert.match(t.last().text, /mini ilova/i)
  assert.equal(t.last().reply_markup.keyboard[0][0].web_app.url, "https://app.example.uz")
  assert.equal(t.qrTexts.length, 0)
})

test("HTTPS bo'lmagan mini ilova manzili tugma sifatida qo'yilmaydi", async () => {
  const t = setup({ users: [linked()], miniAppUrl: "http://localhost:5173" })
  await t.say("salom")
  assert.ok(!t.last().reply_markup.keyboard.flat().some((b) => b.web_app))
})

test("bloklangan mijozga ma'lumot berilmaydi; guruhdagi xabarga javob berilmaydi", async () => {
  const blocked = setup({ users: [linked({ status: "BLOCKED" })], subs: [mkSub()] })
  await blocked.say("📋 Holatim")
  assert.match(blocked.last().text, /faol emas/)
  assert.doesNotMatch(blocked.last().text, /Ali Valiyev/)

  const g = setup({ users: [linked()] })
  await g.bot.handleUpdate({ message: { chat: { id: 1, type: "group" }, from: { id: 500 }, text: "/start" } })
  assert.equal(g.sent.length, 0)
})

test("bir foydalanuvchi daqiqasiga 30 tadan ko'p xabar yubora olmaydi", async () => {
  const t = setup({ users: [linked()] })
  for (let i = 0; i < 40; i++) await t.say("salom")
  assert.equal(t.sent.length, 30)
})

test("matn maxsus belgilar bilan HTML ni buzmaydi", async () => {
  const t = setup({ users: [linked({ fullName: "<b>Hack</b> & Co" })], subs: [] })
  await t.say("📋 Holatim")
  assert.match(t.last().text, /&lt;b&gt;Hack&lt;\/b&gt; &amp; Co/)
})

/* ------------------------------ Webhook (haqiqiy HTTP so'rovlar) ------------------------------ */

const { default: express } = await import("express")
const { createTelegramRouter } = await import("../src/utils/telegramRouter.js")
const { createTelegramClient } = await import("../src/utils/telegram.js")

async function withServer(router, run) {
  const app = express()
  app.use(express.json())
  app.use("/api/telegram", router)
  const server = app.listen(0)
  try { await run(`http://127.0.0.1:${server.address().port}/api/telegram/webhook`) } finally { server.close() }
}
const post = (url, secret, body = { update_id: 1 }) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(secret ? { "X-Telegram-Bot-Api-Secret-Token": secret } : {}) }, body: JSON.stringify(body) })

test("webhook: maxfiy kalitsiz yoki noto'g'ri kalit bilan rad etiladi, to'g'risi qabul qilinadi", async () => {
  const got = []
  const router = createTelegramRouter({ bot: { handleUpdate: async (u) => got.push(u) }, secret: "s".repeat(20) })
  await withServer(router, async (url) => {
    assert.equal((await post(url, null)).status, 401)
    assert.equal((await post(url, "wrong-secret-value-xxxx")).status, 401)
    assert.equal(got.length, 0) // rad etilgan so'rov botga yetib bormadi
    assert.equal((await post(url, "s".repeat(20), { update_id: 7 })).status, 200)
    assert.deepEqual(got, [{ update_id: 7 }])
  })
})

test("webhook: bot xato bersa ham 200 qaytadi (Telegram qayta-qayta yubormasligi uchun); bot o'chiq bo'lsa 404", async () => {
  const noisy = createTelegramRouter({ bot: { handleUpdate: async () => { throw new Error("boom") } }, secret: "s".repeat(20) })
  const origError = console.error
  console.error = () => {}
  try {
    await withServer(noisy, async (url) => assert.equal((await post(url, "s".repeat(20))).status, 200))
  } finally { console.error = origError }
  await withServer(createTelegramRouter({ bot: null, secret: "s".repeat(20) }), async (url) => assert.equal((await post(url, "s".repeat(20))).status, 404))
})

test("Bot API mijozi: JSON va rasm so'rovlari to'g'ri shaklda ketadi, Telegram xatosi Error bo'ladi", async () => {
  const calls = []
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { json: async () => ({ ok: true, result: { id: 1 } }) } }
  const tg = createTelegramClient({ token: "T", fetchImpl })

  await tg.call("sendMessage", { chat_id: 5, text: "salom" })
  assert.equal(calls[0].url, "https://api.telegram.org/botT/sendMessage")
  assert.equal(JSON.parse(calls[0].init.body).text, "salom")

  await tg.sendPhoto(5, Buffer.from("png"), { caption: "x", reply_markup: { inline_keyboard: [] } })
  assert.ok(calls[1].init.body instanceof FormData)
  assert.equal(calls[1].init.body.get("chat_id"), "5")
  assert.equal(calls[1].init.body.get("photo").type, "image/png")

  await tg.editPhoto(5, 42, Buffer.from("png"), { caption: "y" })
  assert.equal(calls[2].url, "https://api.telegram.org/botT/editMessageMedia")
  assert.equal(JSON.parse(calls[2].init.body.get("media")).media, "attach://qr")
  assert.ok(calls[2].init.body.get("qr"))

  const failing = createTelegramClient({ token: "T", fetchImpl: async () => ({ json: async () => ({ ok: false, description: "Forbidden: bot was blocked" }) }) })
  await assert.rejects(() => failing.call("sendMessage", {}), /bot was blocked/)
})