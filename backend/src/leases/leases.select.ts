import { Prisma } from '@prisma/client';

export const LEASE_SELECT = {
  id: true,
  unitId: true,
  tenantId: true,
  startDate: true,
  endDate: true,
  rentAmount: true,
  depositAmount: true,
  billingDay: true,
  currency: true,
  status: true,
  terms: true,
  renewedFromLeaseId: true,
  terminatedAt: true,
  terminationReason: true,
  createdById: true,
  createdAt: true,
  updatedAt: true,
  unit: {
    select: {
      id: true,
      unitNumber: true,
      floor: true,
      bedrooms: true,
      bathrooms: true,
      status: true,
      property: {
        select: {
          id: true,
          name: true,
          addressLine: true,
          city: true,
          region: true,
          country: true,
          ownerId: true,
          owner: {
            select: {
              id: true,
              userId: true,
              name: true,
              phone: true,
              user: { select: { email: true } },
            },
          },
        },
      },
    },
  },
  tenant: {
    select: {
      id: true,
      userId: true,
      name: true,
      phone: true,
      screeningStatus: true,
      user: { select: { email: true } },
    },
  },
  deposit: {
    select: {
      id: true,
      leaseId: true,
      carriedFromLeaseId: true,
      amount: true,
      status: true,
      deductedAmount: true,
      refundedAmount: true,
      settledAt: true,
      deductions: {
        select: {
          id: true,
          reason: true,
          amount: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  },
} satisfies Prisma.LeaseSelect;

export type LeaseView = Prisma.LeaseGetPayload<{ select: typeof LEASE_SELECT }>;
