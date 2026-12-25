import { Prisma } from '@prisma/client';

export const INVOICE_SELECT = {
  id: true,
  invoiceNumber: true,
  leaseId: true,
  periodStart: true,
  periodEnd: true,
  issueDate: true,
  dueDate: true,
  amount: true,
  lateFeeAmount: true,
  totalAmount: true,
  paidAmount: true,
  balance: true,
  status: true,
  type: true,
  notes: true,
  lateFeeAppliedAt: true,
  lateFeeWaivedAt: true,
  lateFeeWaiveReason: true,
  overdueNoticeSentAt: true,
  voidedAt: true,
  voidReason: true,
  createdAt: true,
  updatedAt: true,
  lines: {
    select: {
      id: true,
      description: true,
      amount: true,
      type: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  payments: {
    select: {
      id: true,
      receiptNumber: true,
      amount: true,
      method: true,
      reference: true,
      paidAt: true,
      status: true,
      reversedAt: true,
      reversalReason: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'asc' },
  },
  lease: {
    select: {
      id: true,
      unitId: true,
      tenantId: true,
      currency: true,
      billingDay: true,
      status: true,
      unit: {
        select: {
          id: true,
          unitNumber: true,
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
          user: { select: { email: true } },
        },
      },
    },
  },
} satisfies Prisma.InvoiceSelect;

export type InvoiceView = Prisma.InvoiceGetPayload<{ select: typeof INVOICE_SELECT }>;

export const PAYMENT_SELECT = {
  id: true,
  invoiceId: true,
  tenantId: true,
  amount: true,
  method: true,
  reference: true,
  paidAt: true,
  receiptNumber: true,
  recordedById: true,
  status: true,
  reversedAt: true,
  reversalReason: true,
  createdAt: true,
  updatedAt: true,
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      totalAmount: true,
      paidAmount: true,
      balance: true,
      status: true,
      type: true,
      lease: {
        select: {
          id: true,
          currency: true,
          unit: {
            select: {
              id: true,
              unitNumber: true,
              property: {
                select: {
                  id: true,
                  name: true,
                  ownerId: true,
                  owner: { select: { id: true, userId: true, name: true } },
                },
              },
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
      user: { select: { email: true } },
    },
  },
} satisfies Prisma.PaymentSelect;

export type PaymentView = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>;
