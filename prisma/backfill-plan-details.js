// Bir martalik: mavjud 5 ta abonementga izoh, "nimalar kiradi" qatorlari va "tavsiya" belgisini yozadi
// (seed.js bu maydonlarni faqat yangi yaratilgan abonementlarga yozadi). Ega o'zgartirgan matnga tegmaydi:
// faqat includes bo'sh va note yo'q abonementlar yangilanadi. Xavfsiz: qayta ishga tushirsa ham zarar yo'q.
//   node prisma/backfill-plan-details.js
import "dotenv/config"
import { PrismaClient } from "@prisma/client"

const prisma = new PrismaClient()
const ACCESS = "Zalning barcha jihozlaridan foydalanish"
const VISITS = "Oyiga 15 marta kelish mumkin (kun ora)"

const DETAILS = {
  day: { note: "Bir marta kirish", includes: [ACCESS, "Kirgan kuni davomida amal qiladi"] },
  month: { note: "Bir oy uchun", includes: [ACCESS, VISITS], featured: true },
  quarter: { note: "Uch oy uchun", includes: [ACCESS, VISITS] },
  half: { note: "Olti oy uchun", includes: [ACCESS, VISITS] },
  year: { note: "Bir yil uchun", includes: [ACCESS, VISITS] },
}

for (const [id, data] of Object.entries(DETAILS)) {
  const { count } = await prisma.plan.updateMany({ where: { id, note: null, includes: { isEmpty: true } }, data })
  console.log(id, count ? "yangilandi" : "o'tkazib yuborildi")
}
await prisma.$disconnect()