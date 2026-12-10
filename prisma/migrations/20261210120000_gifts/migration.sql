-- Mijozdan mijozga hadiya. Skript takror ishga tushsa ham xato bermaydi (qo'lda qo'llangan bo'lsa ham migrate deploy buzilmaydi).

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN IF NOT EXISTS "gifted" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "Gift" (
    "id" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "fromSubscriptionId" TEXT NOT NULL,
    "toSubscriptionId" TEXT NOT NULL,
    "dayKey" VARCHAR(10) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Gift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "Gift_toSubscriptionId_key" ON "Gift"("toSubscriptionId");
CREATE INDEX IF NOT EXISTS "Gift_fromUserId_dayKey_idx" ON "Gift"("fromUserId", "dayKey");
CREATE INDEX IF NOT EXISTS "Gift_toUserId_dayKey_idx" ON "Gift"("toUserId", "dayKey");
CREATE INDEX IF NOT EXISTS "Gift_createdAt_idx" ON "Gift"("createdAt");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "Gift" ADD CONSTRAINT "Gift_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Gift" ADD CONSTRAINT "Gift_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Gift" ADD CONSTRAINT "Gift_fromSubscriptionId_fkey" FOREIGN KEY ("fromSubscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Gift" ADD CONSTRAINT "Gift_toSubscriptionId_fkey" FOREIGN KEY ("toSubscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
