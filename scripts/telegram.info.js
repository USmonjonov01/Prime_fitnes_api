// Bot holatini ko'rsatadi: webhook manzili, kutilayotgan yangilanishlar va oxirgi xato.
// Ishlatish:  npm run telegram:info
// "Bot javob bermayapti" bo'lsa birinchi shuni ishga tushiring: Telegram o'zi nima xato ko'rayotganini aytadi.
import { env } from "../src/config.js"
import { createTelegramClient } from "../src/utils/telegram.js"

if (!env.TELEGRAM_BOT_TOKEN) { console.error("TELEGRAM_BOT_TOKEN .env da yo'q"); process.exit(1) }
const tg = createTelegramClient({ token: env.TELEGRAM_BOT_TOKEN })

const me = await tg.call("getMe")
const info = await tg.call("getWebhookInfo")
const commands = await tg.call("getMyCommands")

console.log(`Bot: @${me.username}`)
console.log("Webhook manzili:", info.url || "(O'RNATILMAGAN: node scripts/telegram-setup.js ni ishga tushiring)")
console.log("Kutilayotgan yangilanishlar:", info.pending_update_count)
console.log("Buyruqlar:", commands.map((c) => `/${c.command}`).join(" ") || "(yo'q)")
if (info.last_error_message) {
  const when = info.last_error_date ? new Date(info.last_error_date * 1000).toISOString() : "?"
  console.log(`Oxirgi xato (${when}): ${info.last_error_message}`)
  if (/401/.test(info.last_error_message)) console.log("-> Render dagi TELEGRAM_WEBHOOK_SECRET setWebhook da berilgan kalit bilan bir xil emas. Setup skriptini Render dagi bilan bir xil kalit bilan qayta ishga tushiring.")
  if (/404/.test(info.last_error_message)) console.log("-> Manzil noto'g'ri yoki serverda TELEGRAM_BOT_TOKEN yo'q (bot o'chiq).")
  if (/timeout|5\d\d/i.test(info.last_error_message)) console.log("-> Server javob bermadi yoki xato berdi: Render loglarini ko'ring ([telegram] qatorlari).")
} else {
  console.log("Oxirgi xato: yo'q")
}