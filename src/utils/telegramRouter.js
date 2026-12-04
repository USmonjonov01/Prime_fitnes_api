import { Router } from "express"
import { safeEqual } from "./telegram.js"

// Webhook router. bot va secret tashqaridan beriladi (bazaga tayanmaydi, sinash oson).
// Himoya: Telegram setWebhook da bergan maxfiy kalitni har so'rovda sarlavhada yuboradi, mos kelmasa rad etiladi.
export function createTelegramRouter({ bot, secret }) {
  const router = Router()

  router.post("/webhook", async (req, res) => {
    if (!bot) return res.status(404).end()
    if (!safeEqual(req.get("x-telegram-bot-api-secret-token"), secret)) {
      // Eng ko'p uchraydigan sabab: Render dagi TELEGRAM_WEBHOOK_SECRET setWebhook da berilgani bilan bir xil emas.
      console.warn("[telegram] webhook rad etildi: maxfiy kalit mos kelmadi (401)")
      return res.status(401).end()
    }

    try {
      await bot.handleUpdate(req.body)
    } catch (err) {
      // Xato bo'lsa ham 200 qaytariladi: aks holda Telegram shu yangilanishni qayta-qayta yuboraveradi
      console.error("[telegram]", err?.message ?? err)
    }
    res.status(200).json({ ok: true })
  })

  return router
}