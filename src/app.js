import express from "express"
import net from "node:net"
import { safeEqual } from "./utils/telegram.js"
import helmet from "helmet"
import cors from "cors"
import cookieParser from "cookie-parser"
import rateLimit from "express-rate-limit"
import { corsOrigins, env } from "./config.js"
import { errorHandler, notFoundHandler } from "./middleware/error.js"
import { prisma } from "./db.js"
import auth from "./modules/auth.js"
import plans from "./modules/plans.js"
import customers from "./modules/customers.js"
import staff from "./modules/staff.js"
import subscriptions from "./modules/subscriptions.js"
import visits from "./modules/visits.js"
import dashboard from "./modules/dashboard.js"
import reports from "./modules/reports.js"
import expenses from "./modules/expenses.js"
import me from "./modules/me.js"
import activity from "./modules/activity.js"
import phoneVerification from "./modules/phoneVerification.js"
import telegram from "./modules/telegram.js"

export const app = express()

if (process.env.FLY_APP_NAME) {
  // Fly.io: to'g'ridan-to'g'ri kelgan so'rovda haqiqiy IP "Fly-Client-IP" da (Fly o'zi yozadi, mijoz soxtalashtira olmaydi).
  // Vercel proksi orqali kelsa, Fly-Client-IP Vercel serverining IP si bo'ladi. Shuning uchun proksi haqiqiy IP ni
  // "x-pf-client-ip" da, umumiy maxfiy kalitni "x-pf-proxy-secret" da yuboradi. Kalit mos bo'lsagina o'sha IP ga ishonamiz.
  app.set("trust proxy", 1)
  app.use((req, _res, next) => {
    const secret = process.env.PROXY_SHARED_SECRET
    const flyIp = req.headers["fly-client-ip"]
    const given = req.headers["x-pf-proxy-secret"]
    const real = req.headers["x-pf-client-ip"]
    let ip = typeof flyIp === "string" && flyIp ? flyIp : null
    if (secret && typeof given === "string" && typeof real === "string" && safeEqual(given, secret) && net.isIP(real.trim())) ip = real.trim()
    if (ip) req.headers["x-forwarded-for"] = ip
    next()
  })
} else {
  app.set("trust proxy", 3) // Render/Railway proxy orqasida: rate limit haqiqiy IP bo'yicha ishlaydi
}
app.disable("x-powered-by")
app.use(helmet())
app.use(cors({
  origin: (origin, cb) => (!origin || corsOrigins.includes(origin) ? cb(null, true) : cb(null, false)),
  credentials: true, // refresh cookie uchun
}))
app.use(express.json({ limit: "50kb" }))
app.use(cookieParser())
app.use("/api/telegram", telegram) // umumiy rate limit dan oldin: so'rovlar Telegram serverlaridan keladi
app.use(rateLimit({ windowMs: 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false })) // umumiy: daqiqada 120 so'rov

app.get("/health", async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`
  res.json({ ok: true, instance: env.INSTANCE_NAME })
})

app.use("/api/auth", auth)
app.use("/api/plans", plans)
app.use("/api/customers", customers)
app.use("/api/staff", staff)
app.use("/api/subscriptions", subscriptions)
app.use("/api/visits", visits)
app.use("/api/dashboard", dashboard)
app.use("/api/reports", reports)
app.use("/api/expenses", expenses)
app.use("/api/me", me)
app.use("/api/activity", activity)
app.use("/api/phone", phoneVerification)

app.use(notFoundHandler)
app.use(errorHandler)
