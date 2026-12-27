import { ConflictException } from '@nestjs/common';
import { OwnerStatementStatus } from '@prisma/client';

/**
 * Single source of truth for OwnerStatement lifecycle transitions.
 *
 * | From      | To        | Trigger                      |
 * | --------- | --------- | ---------------------------- |
 * | (none)    | DRAFT     | generate                     |
 * | DRAFT     | FINALIZED | finalize                     |
 * | DRAFT     | VOID      | void (or regenerate)         |
 * | FINALIZED | PAID      | payouts sum to net           |
 * | FINALIZED | VOID      | void (no completed payouts)  |
 * | PAID      | FINALIZED | payout reversal              |
 * | VOID      | none      | final state                  |
 */
export const ALLOWED_STATEMENT_TRANSITIONS: Readonly<
  Record<OwnerStatementStatus, readonly OwnerStatementStatus[]>
> = {
  [OwnerStatementStatus.DRAFT]: [OwnerStatementStatus.FINALIZED, OwnerStatementStatus.VOID],
  [OwnerStatementStatus.FINALIZED]: [OwnerStatementStatus.PAID, OwnerStatementStatus.VOID],
  [OwnerStatementStatus.PAID]: [OwnerStatementStatus.FINALIZED],
  [OwnerStatementStatus.VOID]: [],
};

export function canTransitionStatement(
  from: OwnerStatementStatus,
  to: OwnerStatementStatus,
): boolean {
  return ALLOWED_STATEMENT_TRANSITIONS[from].includes(to);
}

export function assertStatementTransition(
  from: OwnerStatementStatus,
  to: OwnerStatementStatus,
): void {
  if (!canTransitionStatement(from, to)) {
    throw new ConflictException(`Invalid owner statement transition from ${from} to ${to}.`);
  }
}
