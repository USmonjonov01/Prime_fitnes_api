// Botni bir marta sozlaydi: webhook, buyruqlar va "Ochish" (mini ilova) tugmasi.
// Ishlatish:  node scripts/telegram-setup.js https://SIZNING-API.onrender.com
// Kerak:      .env da TELEGRAM_BOT_TOKEN va TELEGRAM_WEBHOOK_SECRET (MINI_APP_URL bo'lsa menyu tugmasi ham qo'yiladi)
// API manzili o'zgarsa (masalan, boshqa hostingga o'tsangiz) shu skriptni qayta ishga tushiring.
import { env } from "../src/config.js"
import { createTelegramClient } from "../src/utils/telegram.js"

const base = (process.argv[2] ?? "").replace(/\/+$/, "")
if (!env.TELEGRAM_BOT_TOKEN) { console.error("TELEGRAM_BOT_TOKEN .env da yo'q"); process.exit(1) }
if (!/^https:\/\//.test(base)) { console.error("API ning HTTPS manzilini bering: node scripts/telegram-setup.js https://sizning-api.onrender.com"); process.exit(1) }

const tg = createTelegramClient({ token: env.TELEGRAM_BOT_TOKEN })

const me = await tg.call("getMe")
console.log(`Bot: @${me.username}`)

await tg.call("setWebhook", {
  url: `${base}/api/telegram/webhook`,
  secret_token: env.TELEGRAM_WEBHOOK_SECRET,
  allowed_updates: ["message", "callback_query"],
  drop_pending_updates: true,
})

await tg.call("setMyCommands", {
  commands: [
    { command: "start", description: "Boshlash va raqamni tasdiqlash" },
    { command: "holat", description: "Mening holatim" },
    { command: "abonement", description: "Abonement holati" },
    { command: "tashriflar", description: "Tashriflar tarixi" },
    { command: "qr", description: "Kirish QR kodi" },
  ],
})

if (env.MINI_APP_URL?.startsWith("https://")) {
  await tg.call("setChatMenuButton", { menu_button: { type: "web_app", text: "Ochish", web_app: { url: env.MINI_APP_URL } } })
  console.log("Menyu tugmasi (mini ilova):", env.MINI_APP_URL)
} else {
  console.log("MINI_APP_URL yo'q yoki HTTPS emas: mini ilova tugmasi qo'yilmadi")
}

const info = await tg.call("getWebhookInfo")
console.log("Webhook:", info.url, info.last_error_message ? `(oxirgi xato: ${info.last_error_message})` : "(xato yo'q)")