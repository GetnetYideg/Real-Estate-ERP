import { CostBorneBy, MaintenanceCategory } from '@prisma/client';

/**
 * Domain event names reserved for Phase 6 (Accounting & Owner Payouts) subscribers.
 * All events are emitted strictly AFTER the database transaction commits.
 */
export const MaintenanceEvent = {
  WORK_ORDER_COMPLETED: 'work_order.completed',
  EXPENSE_RECORDED: 'expense.recorded',
  EXPENSE_REVERSED: 'expense.reversed',
} as const;

export interface WorkOrderCompletedEvent {
  workOrderId: string;
  workOrderNumber: string;
  propertyId: string;
  unitId: string;
  tenantId: string | null;
  vendorId: string | null;
  actualCost: number;
  costBorneBy: CostBorneBy | null;
  completedAt: string;
}

export interface ExpenseRecordedEvent {
  expenseId: string;
  propertyId: string;
  unitId: string | null;
  workOrderId: string | null;
  category: MaintenanceCategory;
  amount: number;
  costBorneBy: CostBorneBy;
  expenseDate: string;
}

export interface ExpenseReversedEvent {
  expenseId: string;
  propertyId: string;
  unitId: string | null;
  workOrderId: string | null;
  amount: number;
  costBorneBy: CostBorneBy;
  reason: string;
}
