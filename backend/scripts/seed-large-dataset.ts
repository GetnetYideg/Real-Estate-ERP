/**
 * Separate large-dataset generator for Phase 7 performance benchmarking.
 * NOT part of the default `npx prisma db seed`.
 *
 * Usage (requires PostgreSQL running and migrations applied):
 *   cd backend && npx ts-node scripts/seed-large-dataset.ts
 *
 * Generates ~50 properties, 2,000 units, 5,000 leases, 60,000 invoices,
 * 60,000 payments, and 10,000 work orders using batched createMany inserts.
 */
import {
  InvoiceStatus,
  InvoiceType,
  LeaseStatus,
  MaintenanceCategory,
  ManagementFeeType,
  PaymentMethod,
  PaymentStatus,
  PrismaClient,
  PropertyType,
  Role,
  UnitStatus,
  UserStatus,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run benchmark dataset generator in production.');
  }

  console.time('seed-large-dataset');
  const pwHash = await argon2.hash('BenchPass123!', { type: argon2.argon2id });

  const ownerUser = await prisma.user.upsert({
    where: { email: 'bench.owner@example.com' },
    update: {},
    create: {
      email: 'bench.owner@example.com',
      passwordHash: pwHash,
      role: Role.OWNER,
      status: UserStatus.ACTIVE,
      ownerProfile: { create: { name: 'Benchmark Owner' } },
    },
    include: { ownerProfile: true },
  });
  const ownerId = ownerUser.ownerProfile!.id;

  const tenantUser = await prisma.user.upsert({
    where: { email: 'bench.tenant@example.com' },
    update: {},
    create: {
      email: 'bench.tenant@example.com',
      passwordHash: pwHash,
      role: Role.TENANT,
      status: UserStatus.ACTIVE,
      tenantProfile: { create: { name: 'Benchmark Tenant' } },
    },
    include: { tenantProfile: true },
  });
  const tenantId = tenantUser.tenantProfile!.id;

  const propRows = Array.from({ length: 50 }, (_, i) => ({
    ownerId,
    name: `Bench Property ${i + 1}`,
    addressLine: `${100 + i} Benchmark Ave`,
    city: ['Austin', 'Seattle', 'Denver', 'Chicago'][i % 4],
    region: 'TX',
    country: 'US',
    type: PropertyType.APARTMENT_BUILDING,
    managementFeeType: ManagementFeeType.PERCENTAGE,
    managementFeeValue: 800,
  }));
  await prisma.property.createMany({ data: propRows });
  const props = await prisma.property.findMany({ where: { ownerId }, select: { id: true } });

  // 2,000 units (40 per property)
  const unitRows = props.flatMap((p, pi) =>
    Array.from({ length: 40 }, (_, ui) => ({
      propertyId: p.id,
      unitNumber: `U-${pi + 1}-${ui + 1}`,
      floor: (ui % 10) + 1,
      bedrooms: (ui % 3) + 1,
      bathrooms: '1.0',
      baseRent: 120000 + (ui % 10) * 10000,
      status: ui < 34 ? UnitStatus.OCCUPIED : ui < 38 ? UnitStatus.VACANT : UnitStatus.UNDER_MAINTENANCE,
    })),
  );
  await prisma.unit.createMany({ data: unitRows });
  const units = await prisma.unit.findMany({
    where: { propertyId: { in: props.map((p) => p.id) } },
    select: { id: true, propertyId: true, baseRent: true },
  });

  // 5,000 leases
  const leaseData = Array.from({ length: 5000 }, (_, i) => {
    const unit = units[i % units.length];
    const isCurrent = i < 2000;
    return {
      unitId: unit.id,
      tenantId,
      startDate: new Date(Date.UTC(isCurrent ? 2026 : 2024, i % 12, 1)),
      endDate: new Date(Date.UTC(isCurrent ? 2027 : 2025, i % 12, 28)),
      rentAmount: unit.baseRent,
      depositAmount: unit.baseRent,
      billingDay: 1,
      status: isCurrent ? LeaseStatus.ACTIVE : LeaseStatus.EXPIRED,
    };
  });
  for (let i = 0; i < leaseData.length; i += 1000) {
    await prisma.lease.createMany({ data: leaseData.slice(i, i + 1000) });
  }
  const leases = await prisma.lease.findMany({
    where: { tenantId },
    select: { id: true, rentAmount: true },
    take: 5000,
  });

  // 60,000 invoices & 60,000 payments (12 months x 5,000 leases)
  const batchSize = 2000;
  let seq = 1;
  for (let m = 0; m < 12; m++) {
    const invRows = leases.map((l) => {
      const idNum = seq++;
      const periodStart = new Date(Date.UTC(2026, m, 1));
      const periodEnd = new Date(Date.UTC(2026, m + 1, 0));
      return {
        invoiceNumber: `BENCH-INV-${String(idNum).padStart(7, '0')}`,
        leaseId: l.id,
        periodStart,
        periodEnd,
        issueDate: periodStart,
        dueDate: periodStart,
        amount: l.rentAmount,
        totalAmount: l.rentAmount,
        paidAmount: l.rentAmount,
        balance: 0,
        status: InvoiceStatus.PAID,
        type: InvoiceType.RENT,
      };
    });
    for (let i = 0; i < invRows.length; i += batchSize) {
      await prisma.invoice.createMany({ data: invRows.slice(i, i + batchSize), skipDuplicates: true });
    }
  }

  const allInvoices = await prisma.invoice.findMany({
    where: { invoiceNumber: { startsWith: 'BENCH-INV-' } },
    select: { id: true, totalAmount: true, issueDate: true },
  });
  for (let i = 0; i < allInvoices.length; i += batchSize) {
    const payRows = allInvoices.slice(i, i + batchSize).map((inv, idx) => ({
      invoiceId: inv.id,
      tenantId,
      amount: inv.totalAmount,
      method: PaymentMethod.BANK_TRANSFER,
      paidAt: inv.issueDate,
      receiptNumber: `BENCH-RCP-${String(i + idx + 1).padStart(7, '0')}`,
      status: PaymentStatus.COMPLETED,
    }));
    await prisma.payment.createMany({ data: payRows, skipDuplicates: true });
  }

  // 10,000 work orders
  for (let i = 0; i < 10_000; i += batchSize) {
    const woRows = Array.from({ length: batchSize }, (_, j) => {
      const idx = i + j;
      const unit = units[idx % units.length];
      return {
        workOrderNumber: `BENCH-WO-${String(idx + 1).padStart(7, '0')}`,
        unitId: unit.id,
        propertyId: unit.propertyId,
        title: `Benchmark issue #${idx + 1}`,
        description: 'Generated for Phase 7 benchmark.',
        category: Object.values(MaintenanceCategory)[idx % 9],
        priority: Object.values(WorkOrderPriority)[idx % 4],
        status: Object.values(WorkOrderStatus)[idx % 6],
      };
    });
    await prisma.workOrder.createMany({ data: woRows, skipDuplicates: true });
  }

  console.timeEnd('seed-large-dataset');
  console.log('Done: 50 properties, 2,000 units, 5,000 leases, ~60k invoices/payments, 10k work orders.');
}

main()
  .catch((err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
