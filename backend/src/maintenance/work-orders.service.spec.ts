import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  CostBorneBy,
  ExpenseStatus,
  LateFeeType,
  MaintenanceCategory,
  Role,
  UnitStatus,
  UserStatus,
  VendorQuoteStatus,
  WorkOrderEventType,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { BillingEvent } from '../billing/billing.events';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { InvoiceGenerationService } from '../billing/invoice-generation.service';
import { NumberSequenceService } from '../billing/number-sequence.service';
import { PaymentsService } from '../billing/payments.service';
import { AuthenticatedUser } from '../common';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from '../units/units.service';
import { MaintenanceSettingsService } from './maintenance-settings.service';
import { MaintenanceEvent } from './maintenance.events';
import { WorkOrdersService } from './work-orders.service';

const admin: AuthenticatedUser = {
  id: 'admin-1',
  email: 'admin@example.com',
  role: Role.ADMIN,
  status: UserStatus.ACTIVE,
};
const manager: AuthenticatedUser = {
  id: 'mgr-1',
  email: 'mgr@example.com',
  role: Role.PROPERTY_MANAGER,
  status: UserStatus.ACTIVE,
};
const tenantUser: AuthenticatedUser = {
  id: 'tu-1',
  email: 't@example.com',
  role: Role.TENANT,
  status: UserStatus.ACTIVE,
};
const vendorUser: AuthenticatedUser = {
  id: 'vu-1',
  email: 'v@example.com',
  role: Role.VENDOR,
  status: UserStatus.ACTIVE,
};

function makeWo(overrides: Record<string, unknown> = {}) {
  return {
    id: 'wo-1',
    workOrderNumber: 'WO-2026-000001',
    unitId: 'u-1',
    propertyId: 'p-1',
    tenantId: 't-1',
    createdById: 'tu-1',
    title: 'Sink leak',
    description: 'Dripping under sink',
    category: MaintenanceCategory.PLUMBING,
    priority: WorkOrderPriority.MEDIUM,
    status: WorkOrderStatus.OPEN,
    vendorId: null,
    assignedAt: null,
    scheduledFor: null,
    startedAt: null,
    completedAt: null,
    closedAt: null,
    cancelledAt: null,
    cancellationReason: null,
    estimatedCost: null,
    actualCost: null,
    costBorneBy: null,
    costBorneReason: null,
    completionNotes: null,
    requiresUnitDowntime: false,
    emergencyConfirmed: false,
    ownerApprovedAt: null,
    ownerApprovedById: null,
    tenantChargeInvoiceId: null,
    slaEscalatedAt: null,
    scheduleOverdueEscalatedAt: null,
    completionReminderSentAt: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    updatedAt: new Date('2026-12-01T10:00:00Z'),
    unit: { id: 'u-1', unitNumber: '101', status: UnitStatus.VACANT },
    property: {
      id: 'p-1',
      name: 'Oakwood',
      addressLine: '1 Oak St',
      ownerId: 'o-1',
      owner: { id: 'o-1', userId: 'ou-1', name: 'Owner One', user: { email: 'o@example.com' } },
    },
    tenant: {
      id: 't-1',
      userId: 'tu-1',
      name: 'Maya',
      phone: '123',
      user: { email: 't@example.com' },
    },
    vendor: null,
    quotes: [],
    events: [
      {
        id: 'ev-1',
        type: WorkOrderEventType.CREATED,
        actorId: 'tu-1',
        body: 'Created',
        metadata: null,
        isInternal: false,
        createdAt: new Date(),
      },
      {
        id: 'ev-2',
        type: WorkOrderEventType.COMMENT,
        actorId: 'mgr-1',
        body: 'SECRET INTERNAL NOTE',
        metadata: null,
        isInternal: true,
        createdAt: new Date(),
      },
    ],
    expenses: [],
    rating: null,
    ...overrides,
  };
}

describe('WorkOrdersService', () => {
  const txMock = {
    workOrder: {
      create: jest.fn(),
      update: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      count: jest.fn(),
    },
    workOrderEvent: { create: jest.fn() },
    vendorQuote: { create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    expense: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
    lease: { findFirst: jest.fn() },
    vendorRating: { create: jest.fn(), aggregate: jest.fn() },
    vendor: { update: jest.fn() },
  };
  const prismaMock = {
    lease: { findFirst: jest.fn() },
    unit: { findFirst: jest.fn() },
    tenant: { findFirst: jest.fn() },
    vendor: { findFirst: jest.fn() },
    vendorQuote: { findFirst: jest.fn(), update: jest.fn() },
    user: { findMany: jest.fn().mockResolvedValue([]) },
    workOrder: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const auditMock = { log: jest.fn() };
  const seqMock = { nextWorkOrderNumber: jest.fn().mockResolvedValue('WO-2026-000001') };
  const unitsMock = { setMaintenanceStatus: jest.fn().mockResolvedValue(true) };
  const invoiceGenMock = {
    createOtherChargeInvoiceInTx: jest.fn().mockResolvedValue({
      event: { invoiceId: 'inv-maint-1', invoiceNumber: 'INV-2026-000099' },
      balance: 18500,
      invoiceNumber: 'INV-2026-000099',
    }),
  };
  const paymentsMock = {
    voidInvoiceInTx: jest.fn().mockResolvedValue({
      event: { invoiceId: 'inv-maint-1' },
    }),
  };
  const billingSettingsMock = {
    getSettings: jest.fn().mockResolvedValue({
      currency: 'USD',
      gracePeriodDays: 5,
      lateFeeType: LateFeeType.FLAT,
      lateFeeValue: 5000,
    }),
  };
  const maintSettingsMock = {
    getSettings: jest.fn().mockResolvedValue({
      ownerApprovalThreshold: 50000,
      tenantChargeDueDays: 14,
    }),
  };
  const mailMock = {
    sendWorkOrderCreatedEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderAssignedEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderStatusEmail: jest.fn().mockResolvedValue(true),
    sendWorkOrderApprovalEmail: jest.fn().mockResolvedValue(true),
  };
  const emitterMock = { emit: jest.fn() };
  const configMock = { get: jest.fn().mockReturnValue({ timezone: 'UTC', locale: 'en-US' }) };

  let service: WorkOrdersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new WorkOrdersService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      seqMock as unknown as NumberSequenceService,
      unitsMock as unknown as UnitsService,
      invoiceGenMock as unknown as InvoiceGenerationService,
      paymentsMock as unknown as PaymentsService,
      billingSettingsMock as unknown as BillingSettingsService,
      maintSettingsMock as unknown as MaintenanceSettingsService,
      mailMock as unknown as MailService,
      emitterMock as unknown as EventEmitter2,
      configMock as unknown as ConfigService,
    );
  });

  it('rejects tenant spoofing unitId/tenantId or missing emergencyConfirmed', async () => {
    await expect(
      service.create(
        {
          unitId: 'other-unit',
          title: 'Leak',
          description: 'Desc',
          category: MaintenanceCategory.PLUMBING,
          priority: WorkOrderPriority.MEDIUM,
        },
        tenantUser,
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.create(
        {
          title: 'Burst pipe',
          description: 'Flooding',
          category: MaintenanceCategory.PLUMBING,
          priority: WorkOrderPriority.EMERGENCY,
        },
        tenantUser,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects tenant with no active/expiring lease', async () => {
    prismaMock.lease.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.create(
        {
          title: 'Leak',
          description: 'Desc',
          category: MaintenanceCategory.PLUMBING,
          priority: WorkOrderPriority.LOW,
        },
        tenantUser,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('warns on vendor category mismatch without failing assignment', async () => {
    prismaMock.workOrder.findUnique.mockResolvedValueOnce(makeWo());
    prismaMock.vendor.findFirst.mockResolvedValueOnce({
      id: 'v-1',
      name: 'Sparky',
      category: MaintenanceCategory.ELECTRICAL,
      isActive: true,
      email: 'v@example.com',
      user: null,
    });
    const assigned = makeWo({
      status: WorkOrderStatus.ASSIGNED,
      vendorId: 'v-1',
      vendor: {
        id: 'v-1',
        name: 'Sparky',
        email: 'v@example.com',
        category: MaintenanceCategory.ELECTRICAL,
        user: null,
      },
    });
    txMock.workOrder.update.mockResolvedValueOnce(assigned);
    txMock.workOrder.findUniqueOrThrow.mockResolvedValueOnce(assigned);

    const res = await service.assign('wo-1', { vendorId: 'v-1' }, manager);
    expect(res.warnings[0]).toContain('ELECTRICAL');
  });

  it('blocks starting over-threshold non-EMERGENCY job without owner approval', async () => {
    prismaMock.workOrder.findUnique.mockResolvedValueOnce(
      makeWo({
        status: WorkOrderStatus.ASSIGNED,
        vendorId: 'v-1',
        estimatedCost: 80000, // > 50000 threshold
        ownerApprovedAt: null,
        priority: WorkOrderPriority.HIGH,
      }),
    );

    await expect(
      service.updateStatus('wo-1', { status: WorkOrderStatus.IN_PROGRESS }, manager),
    ).rejects.toThrow(ConflictException);
  });

  it('allows EMERGENCY over-threshold job to bypass approval and notifies owner', async () => {
    const wo = makeWo({
      status: WorkOrderStatus.ASSIGNED,
      vendorId: 'v-1',
      estimatedCost: 80000,
      ownerApprovedAt: null,
      priority: WorkOrderPriority.EMERGENCY,
    });
    prismaMock.workOrder.findUnique.mockResolvedValueOnce(wo);
    txMock.workOrder.findUniqueOrThrow.mockResolvedValueOnce({
      ...wo,
      status: WorkOrderStatus.IN_PROGRESS,
    });

    await service.updateStatus('wo-1', { status: WorkOrderStatus.IN_PROGRESS }, manager);
    expect(mailMock.sendWorkOrderApprovalEmail).toHaveBeenCalledWith(
      expect.objectContaining({ isEmergencyBypass: true }),
    );
  });

  it('accepts a valid quote, rejects competing quotes, and sets estimatedCost', async () => {
    prismaMock.vendorQuote.findFirst.mockResolvedValueOnce({
      id: 'q-1',
      workOrderId: 'wo-1',
      vendorId: 'v-1',
      amount: 32000,
      validUntil: new Date('2099-01-01'),
      status: VendorQuoteStatus.PENDING,
      vendor: { id: 'v-1', name: 'FlowRight' },
    });
    txMock.workOrder.findUniqueOrThrow.mockResolvedValueOnce(makeWo({ estimatedCost: 32000 }));

    await service.acceptQuote('wo-1', 'q-1', manager);
    expect(txMock.vendorQuote.updateMany).toHaveBeenCalledWith({
      where: { workOrderId: 'wo-1', id: { not: 'q-1' }, status: VendorQuoteStatus.PENDING },
      data: { status: VendorQuoteStatus.REJECTED },
    });
    expect(txMock.workOrder.update).toHaveBeenCalledWith({
      where: { id: 'wo-1' },
      data: { estimatedCost: 32000 },
    });
  });

  it('completes a TENANT-borne work order atomically, posts expense + invoice, restores unit only when no other downtime job runs, and emits events', async () => {
    const inProg = makeWo({
      status: WorkOrderStatus.IN_PROGRESS,
      vendorId: 'v-1',
      requiresUnitDowntime: true,
    });
    prismaMock.workOrder.findUnique.mockResolvedValueOnce(inProg);
    txMock.expense.findFirst.mockResolvedValueOnce(null);
    txMock.lease.findFirst.mockResolvedValueOnce({ id: 'lease-1' });
    txMock.expense.create.mockResolvedValueOnce({
      id: 'exp-1',
      propertyId: 'p-1',
      unitId: 'u-1',
      workOrderId: 'wo-1',
      category: MaintenanceCategory.PLUMBING,
      amount: 18500,
      expenseDate: new Date('2026-12-26'),
      costBorneBy: CostBorneBy.TENANT,
    });
    txMock.workOrder.count.mockResolvedValueOnce(1); // another downtime job still running!
    txMock.workOrder.findUniqueOrThrow.mockResolvedValueOnce({
      ...inProg,
      status: WorkOrderStatus.COMPLETED,
      actualCost: 18500,
      costBorneBy: CostBorneBy.TENANT,
      tenantChargeInvoiceId: 'inv-maint-1',
    });

    await service.complete(
      'wo-1',
      { actualCost: 18500, costBorneBy: CostBorneBy.TENANT, completionNotes: 'Fixed' },
      manager,
    );

    expect(invoiceGenMock.createOtherChargeInvoiceInTx).toHaveBeenCalledTimes(1);
    expect(unitsMock.setMaintenanceStatus).not.toHaveBeenCalled(); // concurrent downtime job still active
    expect(emitterMock.emit).toHaveBeenCalledWith(
      MaintenanceEvent.EXPENSE_RECORDED,
      expect.objectContaining({ expenseId: 'exp-1' }),
    );
    expect(emitterMock.emit).toHaveBeenCalledWith(
      BillingEvent.INVOICE_ISSUED,
      expect.objectContaining({ invoiceId: 'inv-maint-1' }),
    );
    expect(emitterMock.emit).toHaveBeenCalledWith(
      MaintenanceEvent.WORK_ORDER_COMPLETED,
      expect.objectContaining({ workOrderId: 'wo-1' }),
    );
  });

  it('rejects vendor setting costBorneBy on complete and hides internal notes/restricted fields', async () => {
    const inProg = makeWo({
      status: WorkOrderStatus.IN_PROGRESS,
      vendorId: 'v-1',
      vendor: { id: 'v-1', userId: 'vu-1', name: 'FlowRight' },
    });
    prismaMock.workOrder.findUnique.mockResolvedValueOnce(inProg);

    await expect(
      service.complete('wo-1', { actualCost: 10000, costBorneBy: CostBorneBy.OWNER }, vendorUser),
    ).rejects.toThrow(ForbiddenException);

    const tenantView = service.projectForRole(makeWo(), Role.TENANT) as Record<string, unknown>;
    expect(JSON.stringify(tenantView)).not.toContain('SECRET INTERNAL NOTE');
    expect(tenantView.expenses).toBeUndefined();

    const vendorView = service.projectForRole(
      makeWo({ costBorneBy: CostBorneBy.OWNER, tenantChargeInvoiceId: 'inv-1' }),
      Role.VENDOR,
    ) as Record<string, unknown>;
    expect(JSON.stringify(vendorView)).not.toContain('SECRET INTERNAL NOTE');
    expect(vendorView.costBorneBy).toBeUndefined();
    expect(vendorView.tenantChargeInvoiceId).toBeUndefined();
  });

  it('reverses old expense and voids old tenant invoice on cost adjustment', async () => {
    const closed = makeWo({
      status: WorkOrderStatus.CLOSED,
      actualCost: 18500,
      costBorneBy: CostBorneBy.TENANT,
      tenantChargeInvoiceId: 'inv-maint-1',
    });
    prismaMock.workOrder.findUnique.mockResolvedValueOnce(closed);
    txMock.expense.findFirst
      .mockResolvedValueOnce({
        id: 'exp-old',
        propertyId: 'p-1',
        unitId: 'u-1',
        workOrderId: 'wo-1',
        amount: 18500,
        costBorneBy: CostBorneBy.TENANT,
        status: ExpenseStatus.RECORDED,
      })
      .mockResolvedValueOnce(null);
    txMock.expense.create.mockResolvedValueOnce({
      id: 'exp-new',
      propertyId: 'p-1',
      unitId: 'u-1',
      workOrderId: 'wo-1',
      category: MaintenanceCategory.PLUMBING,
      amount: 21000,
      expenseDate: new Date('2026-12-26'),
      costBorneBy: CostBorneBy.OWNER,
    });
    txMock.workOrder.findUniqueOrThrow.mockResolvedValueOnce({
      ...closed,
      actualCost: 21000,
      costBorneBy: CostBorneBy.OWNER,
      tenantChargeInvoiceId: null,
    });

    await service.adjustCost(
      'wo-1',
      { actualCost: 21000, costBorneBy: CostBorneBy.OWNER, reason: 'Corrected invoice' },
      admin,
    );

    const updateCall = txMock.expense.update.mock.calls[0] as [
      { where: { id: string }; data: { status: ExpenseStatus } },
    ];
    expect(updateCall[0].where.id).toBe('exp-old');
    expect(updateCall[0].data.status).toBe(ExpenseStatus.REVERSED);
    expect(paymentsMock.voidInvoiceInTx).toHaveBeenCalledTimes(1);
    expect(emitterMock.emit).toHaveBeenCalledWith(
      MaintenanceEvent.EXPENSE_REVERSED,
      expect.objectContaining({ expenseId: 'exp-old' }),
    );
    expect(emitterMock.emit).toHaveBeenCalledWith(
      MaintenanceEvent.EXPENSE_RECORDED,
      expect.objectContaining({ expenseId: 'exp-new' }),
    );
  });
});
