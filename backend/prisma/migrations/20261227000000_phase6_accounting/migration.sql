-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "NormalBalance" AS ENUM ('DEBIT', 'CREDIT');

-- CreateEnum
CREATE TYPE "JournalSourceType" AS ENUM ('INVOICE', 'PAYMENT', 'PAYMENT_REVERSAL', 'INVOICE_VOID', 'CREDIT_APPLICATION', 'LATE_FEE', 'LATE_FEE_WAIVER', 'EXPENSE', 'EXPENSE_REVERSAL', 'DEPOSIT_RECEIVED', 'DEPOSIT_SETTLEMENT', 'OWNER_STATEMENT', 'OWNER_PAYOUT', 'MANUAL', 'REVERSAL');

-- CreateEnum
CREATE TYPE "JournalEntryStatus" AS ENUM ('POSTED', 'REVERSED');

-- CreateEnum
CREATE TYPE "FiscalPeriodStatus" AS ENUM ('OPEN', 'CLOSED');

-- CreateEnum
CREATE TYPE "OwnerStatementStatus" AS ENUM ('DRAFT', 'FINALIZED', 'PAID', 'VOID');

-- CreateEnum
CREATE TYPE "OwnerStatementLineType" AS ENUM ('RENT', 'LATE_FEE', 'MANAGEMENT_FEE', 'EXPENSE', 'CARRY_FORWARD', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "StatementSourceType" AS ENUM ('PAYMENT', 'EXPENSE', 'PAYMENT_REVERSAL');

-- CreateEnum
CREATE TYPE "PayoutMethod" AS ENUM ('BANK_TRANSFER', 'CASH', 'CHEQUE', 'OTHER');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('COMPLETED', 'REVERSED');

-- CreateEnum
CREATE TYPE "LateFeeOwnership" AS ENUM ('COMPANY', 'OWNER');

-- CreateTable
CREATE TABLE "accounting_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "late_fee_ownership" "LateFeeOwnership" NOT NULL DEFAULT 'COMPANY',
    "statement_period" TEXT NOT NULL DEFAULT 'MONTHLY',
    "auto_generate_day" INTEGER NOT NULL DEFAULT 5,
    "auto_generate_enabled" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounting_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "AccountType" NOT NULL,
    "normal_balance" "NormalBalance" NOT NULL,
    "parent_id" TEXT,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fiscal_periods" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "status" "FiscalPeriodStatus" NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMP(3),
    "closed_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fiscal_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" TEXT NOT NULL,
    "entry_number" TEXT NOT NULL,
    "entry_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "source_type" "JournalSourceType" NOT NULL,
    "source_id" TEXT NOT NULL,
    "property_id" TEXT,
    "owner_id" TEXT,
    "status" "JournalEntryStatus" NOT NULL DEFAULT 'POSTED',
    "reverses_entry_id" TEXT,
    "reversed_by_entry_id" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" TEXT NOT NULL,
    "entry_id" TEXT NOT NULL,
    "account_id" TEXT NOT NULL,
    "debit" INTEGER NOT NULL DEFAULT 0,
    "credit" INTEGER NOT NULL DEFAULT 0,
    "description" TEXT,
    "property_id" TEXT,
    "tenant_id" TEXT,
    "owner_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "owner_statements" (
    "id" TEXT NOT NULL,
    "statement_number" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "OwnerStatementStatus" NOT NULL DEFAULT 'DRAFT',
    "gross_rent" INTEGER NOT NULL DEFAULT 0,
    "late_fees" INTEGER NOT NULL DEFAULT 0,
    "management_fee" INTEGER NOT NULL DEFAULT 0,
    "expenses_deducted" INTEGER NOT NULL DEFAULT 0,
    "adjustments" INTEGER NOT NULL DEFAULT 0,
    "carried_forward_in" INTEGER NOT NULL DEFAULT 0,
    "net_payout" INTEGER NOT NULL DEFAULT 0,
    "carried_forward_out" INTEGER NOT NULL DEFAULT 0,
    "generated_by_id" TEXT,
    "generated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalized_at" TIMESTAMP(3),
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "owner_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "owner_statement_lines" (
    "id" TEXT NOT NULL,
    "statement_id" TEXT NOT NULL,
    "property_id" TEXT,
    "type" "OwnerStatementLineType" NOT NULL,
    "source_type" TEXT,
    "source_id" TEXT,
    "description" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "owner_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "statement_source_links" (
    "id" TEXT NOT NULL,
    "source_type" "StatementSourceType" NOT NULL,
    "source_id" TEXT NOT NULL,
    "statement_id" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "statement_source_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payouts" (
    "id" TEXT NOT NULL,
    "payout_number" TEXT NOT NULL,
    "statement_id" TEXT NOT NULL,
    "owner_id" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" "PayoutMethod" NOT NULL,
    "reference" TEXT,
    "paid_at" DATE NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'COMPLETED',
    "reversed_at" TIMESTAMP(3),
    "reversal_reason" TEXT,
    "recorded_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payouts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_code_key" ON "accounts"("code");

-- CreateIndex
CREATE INDEX "accounts_type_idx" ON "accounts"("type");

-- CreateIndex
CREATE INDEX "accounts_is_active_idx" ON "accounts"("is_active");

-- CreateIndex
CREATE INDEX "accounts_parent_id_idx" ON "accounts"("parent_id");

-- CreateIndex
CREATE INDEX "fiscal_periods_status_idx" ON "fiscal_periods"("status");

-- CreateIndex
CREATE UNIQUE INDEX "fiscal_periods_year_month_key" ON "fiscal_periods"("year", "month");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_entry_number_key" ON "journal_entries"("entry_number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reverses_entry_id_key" ON "journal_entries"("reverses_entry_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reversed_by_entry_id_key" ON "journal_entries"("reversed_by_entry_id");

-- CreateIndex
CREATE INDEX "journal_entries_entry_date_idx" ON "journal_entries"("entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_source_type_idx" ON "journal_entries"("source_type");

-- CreateIndex
CREATE INDEX "journal_entries_property_id_idx" ON "journal_entries"("property_id");

-- CreateIndex
CREATE INDEX "journal_entries_owner_id_idx" ON "journal_entries"("owner_id");

-- CreateIndex
CREATE INDEX "journal_entries_status_idx" ON "journal_entries"("status");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_source_type_source_id_key" ON "journal_entries"("source_type", "source_id");

-- CreateIndex
CREATE INDEX "journal_lines_entry_id_idx" ON "journal_lines"("entry_id");

-- CreateIndex
CREATE INDEX "journal_lines_account_id_idx" ON "journal_lines"("account_id");

-- CreateIndex
CREATE INDEX "journal_lines_property_id_idx" ON "journal_lines"("property_id");

-- CreateIndex
CREATE INDEX "journal_lines_tenant_id_idx" ON "journal_lines"("tenant_id");

-- CreateIndex
CREATE INDEX "journal_lines_owner_id_idx" ON "journal_lines"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "owner_statements_statement_number_key" ON "owner_statements"("statement_number");

-- CreateIndex
CREATE INDEX "owner_statements_owner_id_idx" ON "owner_statements"("owner_id");

-- CreateIndex
CREATE INDEX "owner_statements_status_idx" ON "owner_statements"("status");

-- CreateIndex
CREATE INDEX "owner_statements_period_start_period_end_idx" ON "owner_statements"("period_start", "period_end");

-- CreateIndex
CREATE INDEX "owner_statement_lines_statement_id_idx" ON "owner_statement_lines"("statement_id");

-- CreateIndex
CREATE INDEX "owner_statement_lines_property_id_idx" ON "owner_statement_lines"("property_id");

-- CreateIndex
CREATE INDEX "owner_statement_lines_type_idx" ON "owner_statement_lines"("type");

-- CreateIndex
CREATE INDEX "statement_source_links_statement_id_idx" ON "statement_source_links"("statement_id");

-- CreateIndex
CREATE INDEX "statement_source_links_source_type_source_id_idx" ON "statement_source_links"("source_type", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "payouts_payout_number_key" ON "payouts"("payout_number");

-- CreateIndex
CREATE INDEX "payouts_statement_id_idx" ON "payouts"("statement_id");

-- CreateIndex
CREATE INDEX "payouts_owner_id_idx" ON "payouts"("owner_id");

-- CreateIndex
CREATE INDEX "payouts_paid_at_idx" ON "payouts"("paid_at");

-- CreateIndex
CREATE INDEX "payouts_status_idx" ON "payouts"("status");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_periods" ADD CONSTRAINT "fiscal_periods_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reverses_entry_id_fkey" FOREIGN KEY ("reverses_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "owner_statements" ADD CONSTRAINT "owner_statements_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "owner_statements" ADD CONSTRAINT "owner_statements_generated_by_id_fkey" FOREIGN KEY ("generated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "owner_statement_lines" ADD CONSTRAINT "owner_statement_lines_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "owner_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "owner_statement_lines" ADD CONSTRAINT "owner_statement_lines_property_id_fkey" FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "statement_source_links" ADD CONSTRAINT "statement_source_links_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "owner_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_statement_id_fkey" FOREIGN KEY ("statement_id") REFERENCES "owner_statements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "owners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Phase 6 custom PostgreSQL DDL: sequences, partial unique indexes, CHECK constraints,
-- append-only triggers, and deferred balance enforcement trigger.

CREATE SEQUENCE IF NOT EXISTS "journal_entry_number_seq"
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE SEQUENCE IF NOT EXISTS "owner_statement_number_seq"
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

CREATE SEQUENCE IF NOT EXISTS "payout_number_seq"
    START WITH 1 INCREMENT BY 1 NO MINVALUE NO MAXVALUE CACHE 1;

-- One non-void statement per (owner, period_start, period_end)
CREATE UNIQUE INDEX "owner_statements_owner_period_active_idx"
    ON "owner_statements" ("owner_id", "period_start", "period_end")
    WHERE "status" <> 'VOID';

-- Guarantee a payment or expense is linked to at most ONE active (non-void) statement
CREATE UNIQUE INDEX "statement_source_links_active_unique_idx"
    ON "statement_source_links" ("source_type", "source_id")
    WHERE "is_active" = true;

-- CHECK constraints
ALTER TABLE "journal_lines"
    ADD CONSTRAINT "journal_lines_debit_or_credit_chk"
    CHECK (("debit" > 0 AND "credit" = 0) OR ("credit" > 0 AND "debit" = 0));

ALTER TABLE "fiscal_periods"
    ADD CONSTRAINT "fiscal_periods_month_chk"
    CHECK ("month" BETWEEN 1 AND 12);

ALTER TABLE "payouts"
    ADD CONSTRAINT "payouts_amount_pos_chk"
    CHECK ("amount" > 0);

ALTER TABLE "accounting_settings"
    ADD CONSTRAINT "accounting_settings_day_chk"
    CHECK ("auto_generate_day" BETWEEN 1 AND 28);

-- Append-only guard for journal_lines (blocks ALL UPDATE and DELETE)
CREATE OR REPLACE FUNCTION enforce_journal_lines_append_only()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'journal_lines are append-only and cannot be updated or deleted.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "journal_lines_append_only_trg"
    BEFORE UPDATE OR DELETE ON "journal_lines"
    FOR EACH ROW EXECUTE FUNCTION enforce_journal_lines_append_only();

-- Append-only guard for journal_entries (blocks DELETE; allows UPDATE only for POSTED -> REVERSED)
CREATE OR REPLACE FUNCTION enforce_journal_entries_append_only()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'journal_entries cannot be deleted.';
    END IF;

    IF OLD.status = 'REVERSED' THEN
        RAISE EXCEPTION 'REVERSED journal_entries are immutable.';
    END IF;

    IF NEW.id <> OLD.id
        OR NEW.entry_number <> OLD.entry_number
        OR NEW.entry_date <> OLD.entry_date
        OR NEW.description <> OLD.description
        OR NEW.source_type <> OLD.source_type
        OR NEW.source_id <> OLD.source_id
        OR NEW.property_id IS DISTINCT FROM OLD.property_id
        OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
        OR NEW.reverses_entry_id IS DISTINCT FROM OLD.reverses_entry_id
        OR NEW.created_by_id IS DISTINCT FROM OLD.created_by_id
        OR NEW.created_at <> OLD.created_at
        OR NEW.status <> 'REVERSED'
    THEN
        RAISE EXCEPTION 'journal_entries are immutable except transitioning POSTED -> REVERSED.';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "journal_entries_append_only_trg"
    BEFORE UPDATE OR DELETE ON "journal_entries"
    FOR EACH ROW EXECUTE FUNCTION enforce_journal_entries_append_only();

-- Deferred double-entry balance trigger checked at transaction commit
CREATE OR REPLACE FUNCTION enforce_journal_entry_balanced()
RETURNS TRIGGER AS $$
DECLARE
    line_count INTEGER;
    total_debit BIGINT;
    total_credit BIGINT;
BEGIN
    SELECT COUNT(*), COALESCE(SUM("debit"), 0), COALESCE(SUM("credit"), 0)
    INTO line_count, total_debit, total_credit
    FROM "journal_lines"
    WHERE "entry_id" = NEW.entry_id;

    IF line_count < 2 THEN
        RAISE EXCEPTION 'Journal entry % must have at least 2 lines (found %).', NEW.entry_id, line_count;
    END IF;

    IF total_debit <> total_credit THEN
        RAISE EXCEPTION 'Journal entry % is unbalanced: debits=% credits=%.', NEW.entry_id, total_debit, total_credit;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER "journal_lines_balanced_entry_trg"
    AFTER INSERT ON "journal_lines"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION enforce_journal_entry_balanced();

