-- CreateEnum
CREATE TYPE "LeaseStatus" AS ENUM ('DRAFT', 'ACTIVE', 'EXPIRING', 'EXPIRED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "DepositStatus" AS ENUM ('PENDING', 'HELD', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FORFEITED');

-- CreateEnum
CREATE TYPE "LeaseReminderType" AS ENUM ('EXPIRY_60', 'EXPIRY_30');

-- CreateTable
CREATE TABLE "leases" (
    "id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "rent_amount" INTEGER NOT NULL,
    "deposit_amount" INTEGER NOT NULL,
    "billing_day" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "status" "LeaseStatus" NOT NULL DEFAULT 'DRAFT',
    "terms" TEXT,
    "renewed_from_lease_id" TEXT,
    "terminated_at" DATE,
    "termination_reason" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposits" (
    "id" TEXT NOT NULL,
    "lease_id" TEXT NOT NULL,
    "carried_from_lease_id" TEXT,
    "amount" INTEGER NOT NULL,
    "status" "DepositStatus" NOT NULL DEFAULT 'HELD',
    "deducted_amount" INTEGER NOT NULL DEFAULT 0,
    "refunded_amount" INTEGER NOT NULL DEFAULT 0,
    "settled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "deposits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "deposit_deductions" (
    "id" TEXT NOT NULL,
    "deposit_id" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "deposit_deductions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lease_reminders" (
    "id" TEXT NOT NULL,
    "lease_id" TEXT NOT NULL,
    "type" "LeaseReminderType" NOT NULL,
    "sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lease_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leases_unit_id_idx" ON "leases"("unit_id");

-- CreateIndex
CREATE INDEX "leases_tenant_id_idx" ON "leases"("tenant_id");

-- CreateIndex
CREATE INDEX "leases_status_idx" ON "leases"("status");

-- CreateIndex
CREATE INDEX "leases_end_date_idx" ON "leases"("end_date");

-- CreateIndex
CREATE INDEX "leases_renewed_from_lease_id_idx" ON "leases"("renewed_from_lease_id");

-- CreateIndex
CREATE UNIQUE INDEX "deposits_lease_id_key" ON "deposits"("lease_id");

-- CreateIndex
CREATE INDEX "deposit_deductions_deposit_id_idx" ON "deposit_deductions"("deposit_id");

-- CreateIndex
CREATE UNIQUE INDEX "lease_reminders_lease_id_type_key" ON "lease_reminders"("lease_id", "type");

-- AddForeignKey
ALTER TABLE "leases" ADD CONSTRAINT "leases_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leases" ADD CONSTRAINT "leases_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leases" ADD CONSTRAINT "leases_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leases" ADD CONSTRAINT "leases_renewed_from_lease_id_fkey" FOREIGN KEY ("renewed_from_lease_id") REFERENCES "leases"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_lease_id_fkey" FOREIGN KEY ("lease_id") REFERENCES "leases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "deposit_deductions" ADD CONSTRAINT "deposit_deductions_deposit_id_fkey" FOREIGN KEY ("deposit_id") REFERENCES "deposits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lease_reminders" ADD CONSTRAINT "lease_reminders_lease_id_fkey" FOREIGN KEY ("lease_id") REFERENCES "leases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data integrity checks
ALTER TABLE "leases" ADD CONSTRAINT "leases_billing_day_check" CHECK ("billing_day" BETWEEN 1 AND 28);
ALTER TABLE "leases" ADD CONSTRAINT "leases_date_order_check" CHECK ("end_date" > "start_date");
ALTER TABLE "leases" ADD CONSTRAINT "leases_non_negative_amounts_check" CHECK ("rent_amount" >= 0 AND "deposit_amount" >= 0);
ALTER TABLE "deposits" ADD CONSTRAINT "deposits_non_negative_amounts_check" CHECK ("amount" >= 0 AND "deducted_amount" >= 0 AND "refunded_amount" >= 0);
ALTER TABLE "deposit_deductions" ADD CONSTRAINT "deposit_deductions_amount_check" CHECK ("amount" > 0);

-- Database-level overlap safeguard: a unit cannot have two overlapping ACTIVE or EXPIRING leases.
-- Closed-closed range '[]' allows adjacent leases (e.g., ends 2027-01-31, next starts 2027-02-01).
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "leases"
ADD CONSTRAINT "leases_no_overlapping_active_or_expiring"
EXCLUDE USING gist (
  "unit_id" WITH =,
  daterange("start_date", "end_date", '[]') WITH &&
)
WHERE ("status" IN ('ACTIVE', 'EXPIRING'));

