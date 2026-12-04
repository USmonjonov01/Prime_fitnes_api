-- Plan jadvaliga abonement tavsifi va chegirma ustunlari.
-- IF NOT EXISTS: ustunlar bazada allaqachon bo'lsa ham xato bermaydi.
ALTER TABLE "Plan"
  ADD COLUMN IF NOT EXISTS "note" TEXT,
  ADD COLUMN IF NOT EXISTS "includes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN IF NOT EXISTS "featured" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "discountPrice" INTEGER,
  ADD COLUMN IF NOT EXISTS "discountUntil" TIMESTAMP(3);