-- CreateTable
CREATE TABLE "dashboard_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "overdue_days_threshold" INTEGER NOT NULL DEFAULT 7,
    "vacancy_days_threshold" INTEGER NOT NULL DEFAULT 30,
    "default_trend_months" INTEGER NOT NULL DEFAULT 12,
    "export_row_cap" INTEGER NOT NULL DEFAULT 10000,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "dashboard_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leases_status_end_date_start_date_idx" ON "leases"("status", "end_date", "start_date");

-- CreateIndex
CREATE INDEX "invoices_status_due_date_type_idx" ON "invoices"("status", "due_date", "type");

-- CreateIndex
CREATE INDEX "invoices_issue_date_type_status_idx" ON "invoices"("issue_date", "type", "status");

-- CreateIndex
CREATE INDEX "payments_status_paid_at_idx" ON "payments"("status", "paid_at");

-- CreateIndex
CREATE INDEX "work_orders_property_id_status_priority_created_at_idx" ON "work_orders"("property_id", "status", "priority", "created_at");

-- CreateIndex
CREATE INDEX "work_orders_unit_id_category_created_at_idx" ON "work_orders"("unit_id", "category", "created_at");

-- CreateIndex
CREATE INDEX "expenses_status_cost_borne_by_expense_date_idx" ON "expenses"("status", "cost_borne_by", "expense_date");

-- CreateIndex
CREATE INDEX "audit_logs_created_at_action_idx" ON "audit_logs"("created_at", "action");

