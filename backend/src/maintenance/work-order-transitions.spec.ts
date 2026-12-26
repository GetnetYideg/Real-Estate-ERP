import { ConflictException } from '@nestjs/common';
import { WorkOrderStatus } from '@prisma/client';
import {
  ALLOWED_WORK_ORDER_TRANSITIONS,
  assertWorkOrderTransition,
  canTransitionWorkOrder,
} from './work-order-transitions';

describe('WorkOrder status transition map', () => {
  const allStatuses = Object.values(WorkOrderStatus);

  it('allows every explicitly permitted transition and rejects all others', () => {
    for (const from of allStatuses) {
      const allowed = ALLOWED_WORK_ORDER_TRANSITIONS[from];
      for (const to of allStatuses) {
        if (allowed.includes(to)) {
          expect(canTransitionWorkOrder(from, to)).toBe(true);
          expect(() => assertWorkOrderTransition(from, to)).not.toThrow();
        } else {
          expect(canTransitionWorkOrder(from, to)).toBe(false);
          expect(() => assertWorkOrderTransition(from, to)).toThrow(ConflictException);
        }
      }
    }
  });

  it('keeps CLOSED and CANCELLED as final states with zero outgoing transitions', () => {
    expect(ALLOWED_WORK_ORDER_TRANSITIONS.CLOSED).toEqual([]);
    expect(ALLOWED_WORK_ORDER_TRANSITIONS.CANCELLED).toEqual([]);
  });
});
