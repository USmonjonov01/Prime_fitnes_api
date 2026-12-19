import express from "express"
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
  // Fly.io: haqiqiy mijoz IP sini Fly proxy o'zi "Fly-Client-IP" ga yozadi (mijoz uni soxtalashtira olmaydi).
  // Mijoz yuborgan X-Forwarded-For ga ishonilmaydi: u shu sarlavha bilan almashtiriladi.
  app.set("trust proxy", 1)
  app.use((req, _res, next) => {
    const ip = req.headers["fly-client-ip"]
    if (typeof ip === "string" && ip) req.headers["x-forwarded-for"] = ip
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
