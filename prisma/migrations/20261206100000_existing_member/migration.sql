-- Avvaldan zalda bor mijozning abonementi (ega qo'lda kiritadi) daromad hisobotiga kirmasligi uchun belgi.
-- IF NOT EXISTS: ustun bazada allaqachon bo'lsa ham xato bermaydi.
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "imported" BOOLEAN NOT NULL DEFAULT false;