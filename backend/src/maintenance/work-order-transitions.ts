import { ConflictException } from '@nestjs/common';
import { WorkOrderStatus } from '@prisma/client';

/**
 * Single source of truth for allowed WorkOrder status transitions (Phase 5 Section 4).
 *
 * | From                          | To          | Trigger                            |
 * | ----------------------------- | ----------- | ---------------------------------- |
 * | OPEN                          | ASSIGNED    | assign vendor                      |
 * | ASSIGNED                      | OPEN        | unassign / vendor declines         |
 * | ASSIGNED                      | IN_PROGRESS | vendor or manager starts           |
 * | IN_PROGRESS                   | COMPLETED   | complete (records cost)            |
 * | COMPLETED                     | CLOSED      | manager closes (after review)      |
 * | COMPLETED                     | IN_PROGRESS | manager reopens (rework needed)    |
 * | OPEN / ASSIGNED / IN_PROGRESS | CANCELLED   | cancel (reason required)           |
 * | CLOSED, CANCELLED             | none        | final states                       |
 */
export const ALLOWED_WORK_ORDER_TRANSITIONS: Readonly<
  Record<WorkOrderStatus, readonly WorkOrderStatus[]>
> = {
  [WorkOrderStatus.OPEN]: [WorkOrderStatus.ASSIGNED, WorkOrderStatus.CANCELLED],
  [WorkOrderStatus.ASSIGNED]: [
    WorkOrderStatus.OPEN,
    WorkOrderStatus.IN_PROGRESS,
    WorkOrderStatus.CANCELLED,
  ],
  [WorkOrderStatus.IN_PROGRESS]: [WorkOrderStatus.COMPLETED, WorkOrderStatus.CANCELLED],
  [WorkOrderStatus.COMPLETED]: [WorkOrderStatus.CLOSED, WorkOrderStatus.IN_PROGRESS],
  [WorkOrderStatus.CLOSED]: [],
  [WorkOrderStatus.CANCELLED]: [],
};

export const FINAL_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  WorkOrderStatus.CLOSED,
  WorkOrderStatus.CANCELLED,
];

export const OPEN_WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  WorkOrderStatus.OPEN,
  WorkOrderStatus.ASSIGNED,
  WorkOrderStatus.IN_PROGRESS,
];

export function canTransitionWorkOrder(from: WorkOrderStatus, to: WorkOrderStatus): boolean {
  return ALLOWED_WORK_ORDER_TRANSITIONS[from].includes(to);
}

export function assertWorkOrderTransition(from: WorkOrderStatus, to: WorkOrderStatus): void {
  if (!canTransitionWorkOrder(from, to)) {
    throw new ConflictException(`Invalid work order status transition from ${from} to ${to}.`);
  }
}
