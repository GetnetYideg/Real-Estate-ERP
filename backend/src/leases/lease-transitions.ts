import { ConflictException } from '@nestjs/common';
import { LeaseStatus } from '@prisma/client';

/**
 * Single source of truth for permitted Lease status transitions.
 *
 * | From                | To                     | Triggered by                            |
 * | ------------------- | ---------------------- | --------------------------------------- |
 * | DRAFT               | ACTIVE                 | activate                                |
 * | ACTIVE              | EXPIRING               | daily job (ending within 60 days)       |
 * | ACTIVE / EXPIRING   | TERMINATED             | terminate                               |
 * | ACTIVE / EXPIRING   | EXPIRED                | daily job (end date passed)             |
 * | EXPIRED, TERMINATED | none                   | final states                            |
 */
export const LEASE_ALLOWED_TRANSITIONS: Readonly<Record<LeaseStatus, readonly LeaseStatus[]>> = {
  [LeaseStatus.DRAFT]: [LeaseStatus.ACTIVE],
  [LeaseStatus.ACTIVE]: [LeaseStatus.EXPIRING, LeaseStatus.TERMINATED, LeaseStatus.EXPIRED],
  [LeaseStatus.EXPIRING]: [LeaseStatus.TERMINATED, LeaseStatus.EXPIRED],
  [LeaseStatus.EXPIRED]: [],
  [LeaseStatus.TERMINATED]: [],
};

export function canTransitionLease(from: LeaseStatus, to: LeaseStatus): boolean {
  return LEASE_ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertLeaseTransition(from: LeaseStatus, to: LeaseStatus): void {
  if (!canTransitionLease(from, to)) {
    throw new ConflictException(`Invalid lease status transition from ${from} to ${to}.`);
  }
}

export const OCCUPYING_LEASE_STATUSES: readonly LeaseStatus[] = [
  LeaseStatus.ACTIVE,
  LeaseStatus.EXPIRING,
];
