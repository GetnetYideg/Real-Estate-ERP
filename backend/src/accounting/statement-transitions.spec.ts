import { ConflictException } from '@nestjs/common';
import { OwnerStatementStatus } from '@prisma/client';
import {
  ALLOWED_STATEMENT_TRANSITIONS,
  assertStatementTransition,
  canTransitionStatement,
} from './statement-transitions';

describe('OwnerStatement status transition map', () => {
  const allStatuses = Object.values(OwnerStatementStatus);

  it('allows every explicitly permitted transition and rejects all others', () => {
    for (const from of allStatuses) {
      const allowed = ALLOWED_STATEMENT_TRANSITIONS[from];
      for (const to of allStatuses) {
        if (allowed.includes(to)) {
          expect(canTransitionStatement(from, to)).toBe(true);
          expect(() => assertStatementTransition(from, to)).not.toThrow();
        } else {
          expect(canTransitionStatement(from, to)).toBe(false);
          expect(() => assertStatementTransition(from, to)).toThrow(ConflictException);
        }
      }
    }
  });

  it('keeps VOID as a final state with zero outgoing transitions', () => {
    expect(ALLOWED_STATEMENT_TRANSITIONS.VOID).toEqual([]);
  });
});
