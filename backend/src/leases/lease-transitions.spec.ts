import { ConflictException } from '@nestjs/common';
import { LeaseStatus } from '@prisma/client';
import {
  assertLeaseTransition,
  canTransitionLease,
  LEASE_ALLOWED_TRANSITIONS,
} from './lease-transitions';

describe('lease-transitions', () => {
  const allStatuses = Object.values(LeaseStatus);

  it('allows every documented valid transition', () => {
    const allowedPairs: Array<[LeaseStatus, LeaseStatus]> = [
      [LeaseStatus.DRAFT, LeaseStatus.ACTIVE],
      [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING],
      [LeaseStatus.ACTIVE, LeaseStatus.TERMINATED],
      [LeaseStatus.ACTIVE, LeaseStatus.EXPIRED],
      [LeaseStatus.EXPIRING, LeaseStatus.TERMINATED],
      [LeaseStatus.EXPIRING, LeaseStatus.EXPIRED],
    ];

    for (const [from, to] of allowedPairs) {
      expect(canTransitionLease(from, to)).toBe(true);
      expect(() => assertLeaseTransition(from, to)).not.toThrow();
    }
  });

  it('rejects every disallowed transition with 409 ConflictException', () => {
    for (const from of allStatuses) {
      for (const to of allStatuses) {
        if (!LEASE_ALLOWED_TRANSITIONS[from].includes(to)) {
          expect(canTransitionLease(from, to)).toBe(false);
          expect(() => assertLeaseTransition(from, to)).toThrow(ConflictException);
        }
      }
    }
  });

  it('treats EXPIRED and TERMINATED as strictly final states', () => {
    expect(LEASE_ALLOWED_TRANSITIONS[LeaseStatus.EXPIRED]).toEqual([]);
    expect(LEASE_ALLOWED_TRANSITIONS[LeaseStatus.TERMINATED]).toEqual([]);
  });
});
