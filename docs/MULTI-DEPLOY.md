# Uchta server, bitta baza

Backend (Fly, Render, SnapDeploy) bitta Supabase bazaga ulanadi. Brauzer faqat frontend domeniga (Vercel) murojaat qiladi,
Vercel funksiyasi (`Prime_fitnes` repo, `api/[...path].js`) so'rovni birinchi ishlayotgan serverga yo'naltiradi.
Refresh cookie (`pf_refresh`) frontend domenida qoladi, shuning uchun server almashganda foydalanuvchi tizimdan chiqmaydi.

## Env (uchala serverda bir xil)
DATABASE_URL, DIRECT_URL, JWT_ACCESS_SECRET (aynan bir xil, aks holda bir serverda olingan token boshqasida yaroqsiz),
CORS_ORIGINS, TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, MINI_APP_URL, SMS_* / ESKIZ_*.

Har serverda alohida: `INSTANCE_NAME` = `fly` | `render` | `snapdeploy`. PORT ni qo'lda qo'ymang (Dockerfile 8080 beradi).

## Telegram bot
Bot webhook orqali ishlaydi (polling va cron yo'q), shuning uchun "lider" kerak emas. Webhook manzilini BITTA joyga,
frontend domeniga qo'ying: `https://<frontend-domen>/api/telegram/webhook`. Vercel funksiyasi uni ishlayotgan serverga yuboradi.
Eski manzil (to'g'ridan-to'g'ri Fly/Render) qolsa, o'sha server o'chganda bot ham javob bermaydi.

## Tekshirish
`https://<frontend-domen>/api/failover-status` har bir serverning holati, kechikishi va nomini ko'rsatadi.
