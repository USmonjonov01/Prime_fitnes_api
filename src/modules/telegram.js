import { env } from "../config.js"
import { prisma } from "../db.js"
import { createBot } from "../utils/telegramBot.js"
import { createTelegramClient } from "../utils/telegram.js"
import { createTelegramRouter } from "../utils/telegramRouter.js"

// Telegram yuboradigan yangilanishlar (xabar, tugma bosilishi) shu yerga keladi: POST /api/telegram/webhook
// Bu router umumiy rate limit DAN OLDIN ulanadi (app.js): barcha so'rovlar Telegram serverlaridan, bir nechta IP dan keladi.
// TELEGRAM_BOT_TOKEN bo'lmasa bot o'chiq: manzil 404 qaytaradi.
const bot = env.TELEGRAM_BOT_TOKEN
  ? createBot({ prisma, tg: createTelegramClient({ token: env.TELEGRAM_BOT_TOKEN }), miniAppUrl: env.MINI_APP_URL ?? "" })
  : null

export default createTelegramRouter({ bot, secret: env.TELEGRAM_WEBHOOK_SECRET })