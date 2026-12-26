-- CreateEnum
CREATE TYPE "MaintenanceCategory" AS ENUM ('PLUMBING', 'ELECTRICAL', 'HVAC', 'CLEANING', 'PAINTING', 'CARPENTRY', 'PEST_CONTROL', 'GENERAL', 'OTHER');

-- CreateEnum
CREATE TYPE "WorkOrderPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "WorkOrderStatus" AS ENUM ('OPEN', 'ASSIGNED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "WorkOrderEventType" AS ENUM ('CREATED', 'ASSIGNED', 'UNASSIGNED', 'STATUS_CHANGED', 'COMMENT', 'QUOTE_ADDED', 'QUOTE_ACCEPTED', 'QUOTE_REJECTED', 'QUOTE_EXPIRED', 'APPROVED', 'COST_RECORDED', 'COST_ADJUSTED', 'RATED', 'SLA_ESCALATED', 'COMPLETION_REMINDER_SENT');

-- CreateEnum
CREATE TYPE "VendorQuoteStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "CostBorneBy" AS ENUM ('OWNER', 'TENANT', 'COMPANY');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('RECORDED', 'REVERSED');

-- AlterEnum
ALTER TYPE "DocumentEntityType" ADD VALUE 'WORK_ORDER';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "DocumentCategory" ADD VALUE 'MAINTENANCE_PHOTO';
ALTER TYPE "DocumentCategory" ADD VALUE 'INVOICE_RECEIPT';

-- AlterEnum
ALTER TYPE "InvoiceLineType" ADD VALUE 'MAINTENANCE_CHARGE';

-- DropForeignKey
ALTER TABLE "vendors" DROP CONSTRAINT "vendors_user_id_fkey";

-- DropIndex
DROP INDEX "invoices_lease_id_period_start_type_key";

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "work_order_id" TEXT;

-- AlterTable
ALTER TABLE "vendors" DROP COLUMN "rating",
ADD COLUMN     "average_rating" DECIMAL(3,2),
ADD COLUMN     "company_name" TEXT,
ADD COLUMN     "contact_name" TEXT,
ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "hourly_rate" INTEGER,
ADD COLUMN     "is_active" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "rating_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "service_areas" TEXT[] DEFAULT ARRAY[]::TEXT[],
ALTER COLUMN "user_id" DROP NOT NULL,
DROP COLUMN "category",
ADD COLUMN     "category" "MaintenanceCategory" NOT NULL DEFAULT 'GENERAL';

-- CreateTable
CREATE TABLE "maintenance_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "owner_approval_threshold" INTEGER NOT NULL DEFAULT 50000,
    "sla_emergency_hours" INTEGER NOT NULL DEFAULT 4,
    "sla_high_hours" INTEGER NOT NULL DEFAULT 24,
    "sla_medium_hours" INTEGER NOT NULL DEFAULT 72,
    "sla_low_hours" INTEGER NOT NULL DEFAULT 168,
    "unreviewed_completion_days" INTEGER NOT NULL DEFAULT 7,
    "tenant_charge_due_days" INTEGER NOT NULL DEFAULT 14,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "maintenance_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_orders" (
    "id" TEXT NOT NULL,
    "work_order_number" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "property_id" TEXT NOT NULL,
    "tenant_id" TEXT,
    "created_by_id" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "category" "MaintenanceCategory" NOT NULL,
    "priority" "WorkOrderPriority" NOT NULL,
    "status" "WorkOrderStatus" NOT NULL DEFAULT 'OPEN',
    "vendor_id" TEXT,
    "assigned_at" TIMESTAMP(3),
    "scheduled_for" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancellation_reason" TEXT,
    "estimated_cost" INTEGER,
    "actual_cost" INTEGER,
    "cost_borne_by" "CostBorneBy",
    "cost_borne_reason" TEXT,
    "completion_notes" TEXT,
    "requires_unit_downtime" BOOLEAN NOT NULL DEFAULT false,
    "emergency_confirmed" BOOLEAN NOT NULL DEFAULT false,
    "owner_approved_at" TIMESTAMP(3),
    "owner_approved_by_id" TEXT,
    "tenant_charge_invoice_id" TEXT,
    "sla_escalated_at" TIMESTAMP(3),
    "schedule_overdue_escalated_at" TIMESTAMP(3),
    "completion_reminder_sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_order_events" (
    "id" TEXT NOT NULL,
    "work_order_id" TEXT NOT NULL,
    "type" "WorkOrderEventType" NOT NULL,
    "actor_id" TEXT,
    "body" TEXT NOT NULL,
    "metadata" JSONB,
    "is_internal" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "work_order_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_quotes" (
    "id" TEXT NOT NULL,
    "work_order_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "valid_until" DATE NOT NULL,
    "status" "VendorQuoteStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" TEXT NOT NULL,
    "property_id" TEXT NOT NULL,
    "unit_id" TEXT,
    "work_order_id" TEXT,
    "category" "MaintenanceCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "expense_date" DATE NOT NULL,
    "cost_borne_by" "CostBorneBy" NOT NULL,
    "status" "ExpenseStatus" NOT NULL DEFAULT 'RECORDED',
    "recorded_by_id" TEXT,
    "reversed_at" TIMESTAMP(3),
    "reversal_reason" TEXT,
    "replaces_expense_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_ratings" (
    "id" TEXT NOT NULL,
    "work_order_id" TEXT NOT NULL,
    "vendor_id" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT,
    "rated_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "work_orders_work_order_number_key" ON "work_orders"("work_order_number");

-- CreateIndex
CREATE INDEX "work_orders_unit_id_idx" ON "work_orders"("unit_id");

-- CreateIndex
CREATE INDEX "work_orders_property_id_idx" ON "work_orders"("property_id");

-- CreateIndex
CREATE INDEX "work_orders_tenant_id_idx" ON "work_orders"("tenant_id");

-- CreateIndex
CREATE INDEX "work_orders_vendor_id_idx" ON "work_orders"("vendor_id");

-- CreateIndex
CREATE INDEX "work_orders_status_idx" ON "work_orders"("status");

-- CreateIndex
CREATE INDEX "work_orders_priority_idx" ON "work_orders"("priority");

-- CreateIndex
CREATE INDEX "work_orders_category_idx" ON "work_orders"("category");

-- CreateIndex
CREATE INDEX "work_orders_created_at_idx" ON "work_orders"("created_at");

-- CreateIndex
CREATE INDEX "work_order_events_work_order_id_created_at_idx" ON "work_order_events"("work_order_id", "created_at");

-- CreateIndex
CREATE INDEX "work_order_events_is_internal_idx" ON "work_order_events"("is_internal");

-- CreateIndex
CREATE INDEX "vendor_quotes_work_order_id_idx" ON "vendor_quotes"("work_order_id");

-- CreateIndex
CREATE INDEX "vendor_quotes_vendor_id_idx" ON "vendor_quotes"("vendor_id");

-- CreateIndex
CREATE INDEX "vendor_quotes_status_idx" ON "vendor_quotes"("status");

-- CreateIndex
CREATE INDEX "vendor_quotes_valid_until_idx" ON "vendor_quotes"("valid_until");

-- CreateIndex
CREATE INDEX "expenses_property_id_idx" ON "expenses"("property_id");

-- CreateIndex
CREATE INDEX "expenses_unit_id_idx" ON "expenses"("unit_id");

-- CreateIndex
CREATE INDEX "expenses_work_order_id_idx" ON "expenses"("work_order_id");

-- CreateIndex
CREATE INDEX "expenses_category_idx" ON "expenses"("category");

-- CreateIndex
CREATE INDEX "expenses_cost_borne_by_idx" ON "expenses"("cost_borne_by");

-- CreateIndex
CREATE INDEX "expenses_expense_date_idx" ON "expenses"("expense_date");

-- CreateIndex
CREATE INDEX "expenses_status_idx" ON "expenses"("status");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_ratings_work_order_id_key" ON "vendor_ratings"("work_order_id");

-- CreateIndex
CREATE INDEX "vendor_ratings_vendor_id_idx" ON "vendor_ratings"("vendor_id");

-- CreateIndex
CREATE INDEX "invoices_work_order_id_idx" ON "invoices"("work_order_id");

-- CreateIndex
CREATE INDEX "vendors_category_idx" ON "vendors"("category");

-- CreateIndex
CREATE INDEX "vendors_is_active_idx" ON "vendors"("is_active");

-- CreateIndex
CREATE INDEX "vendors_average_rating_idx" ON "vendors"("average_rating");

-- CreateIndex
CREATE INDEX "vendors_deleted_at_idx" ON "vendors"("deleted_at");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_owner_approved_by_id_fkey" FOREIGN KEY ("owner_approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_orders" ADD CONSTRAINT "work_orders_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_order_events" ADD CONSTRAINT "work_order_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotes" ADD CONSTRAINT "vendor_quotes_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_quotes" ADD CONSTRAINT "vendor_quotes_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "units"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_replaces_expense_id_fkey" FOREIGN KEY ("replaces_expense_id") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ratings" ADD CONSTRAINT "vendor_ratings_work_order_id_fkey" FOREIGN KEY ("work_order_id") REFERENCES "work_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ratings" ADD CONSTRAINT "vendor_ratings_vendor_id_fkey" FOREIGN KEY ("vendor_id") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_ratings" ADD CONSTRAINT "vendor_ratings_rated_by_id_fkey" FOREIGN KEY ("rated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Phase 5 custom PostgreSQL DDL: sequence, partial unique indexes, and CHECK constraints

CREATE SEQUENCE IF NOT EXISTS "work_order_number_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

-- Replace unconditional invoice uniqueness with RENT/DEPOSIT-only partial index
-- so multiple OTHER maintenance charge invoices can be issued on the same date.
CREATE UNIQUE INDEX "invoices_lease_id_period_start_type_recurring_idx"
    ON "invoices" ("lease_id", "period_start", "type")
    WHERE "type" IN ('RENT', 'DEPOSIT');

-- Guarantee at most ONE active RECORDED expense per work order (idempotent completion),
-- while retaining full immutable REVERSED expense history on cost adjustments / reopens.
CREATE UNIQUE INDEX "expenses_work_order_id_recorded_idx"
    ON "expenses" ("work_order_id")
    WHERE "work_order_id" IS NOT NULL AND "status" = 'RECORDED';

-- Integrity CHECK constraints
ALTER TABLE "vendor_ratings"
    ADD CONSTRAINT "vendor_ratings_rating_range_chk"
    CHECK ("rating" BETWEEN 1 AND 5);

ALTER TABLE "vendors"
    ADD CONSTRAINT "vendors_hourly_rate_non_neg_chk"
    CHECK ("hourly_rate" IS NULL OR "hourly_rate" >= 0);

ALTER TABLE "vendor_quotes"
    ADD CONSTRAINT "vendor_quotes_amount_non_neg_chk"
    CHECK ("amount" >= 0);

ALTER TABLE "expenses"
    ADD CONSTRAINT "expenses_amount_non_neg_chk"
    CHECK ("amount" >= 0);

ALTER TABLE "work_orders"
    ADD CONSTRAINT "work_orders_estimated_cost_non_neg_chk"
    CHECK ("estimated_cost" IS NULL OR "estimated_cost" >= 0),
    ADD CONSTRAINT "work_orders_actual_cost_non_neg_chk"
    CHECK ("actual_cost" IS NULL OR "actual_cost" >= 0);

ALTER TABLE "maintenance_settings"
    ADD CONSTRAINT "maintenance_settings_positive_chk"
    CHECK (
        "owner_approval_threshold" >= 0
        AND "sla_emergency_hours" > 0
        AND "sla_high_hours" > 0
        AND "sla_medium_hours" > 0
        AND "sla_low_hours" > 0
        AND "unreviewed_completion_days" > 0
        AND "tenant_charge_due_days" >= 0
    );

