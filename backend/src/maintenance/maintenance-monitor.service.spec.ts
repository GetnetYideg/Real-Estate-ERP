import { ConfigService } from '@nestjs/config';
import { Role, VendorQuoteStatus, WorkOrderPriority } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceMonitorService } from './maintenance-monitor.service';
import { MaintenanceSettingsService } from './maintenance-settings.service';

describe('MaintenanceMonitorService.runDaily', () => {
  const txMock = {
    workOrder: { update: jest.fn() },
    workOrderEvent: { create: jest.fn() },
    vendorQuote: { update: jest.fn() },
  };
  const prismaMock = {
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ email: 'mgr@example.com', staffProfile: { name: 'Mgr' } }]),
    },
    workOrder: { findMany: jest.fn() },
    vendorQuote: { findMany: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const settingsMock = {
    getSettings: jest.fn().mockResolvedValue({
      slaEmergencyHours: 4,
      slaHighHours: 24,
      slaMediumHours: 72,
      slaLowHours: 168,
      unreviewedCompletionDays: 7,
    }),
  };
  const auditMock = { log: jest.fn() };
  const mailMock = { sendWorkOrderEscalationEmail: jest.fn().mockResolvedValue(true) };
  const configMock = {
    get: jest.fn((k: string) =>
      k === 'app' ? { timezone: 'UTC', enableManualJobs: true } : 'development',
    ),
  };

  let service: MaintenanceMonitorService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new MaintenanceMonitorService(
      prismaMock as unknown as PrismaService,
      settingsMock as unknown as MaintenanceSettingsService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('escalates overdue SLA jobs, expires pending quotes, sends unreviewed reminders, and is idempotent on re-run', async () => {
    const now = new Date('2026-12-26T12:00:00Z');
    prismaMock.workOrder.findMany
      // 1. OPEN
      .mockResolvedValueOnce([
        {
          id: 'wo-open',
          workOrderNumber: 'WO-1',
          title: 'Emergency leak',
          priority: WorkOrderPriority.EMERGENCY,
          createdAt: new Date('2026-12-26T06:00:00Z'), // 6h > 4h SLA
        },
      ])
      // 2. Missed schedules
      .mockResolvedValueOnce([])
      // 3. Unreviewed COMPLETED
      .mockResolvedValueOnce([
        {
          id: 'wo-done',
          workOrderNumber: 'WO-2',
          title: 'Old repair',
        },
      ]);
    prismaMock.vendorQuote.findMany.mockResolvedValueOnce([
      { id: 'q-1', workOrderId: 'wo-open', validUntil: new Date('2026-12-20') },
    ]);

    const first = await service.runDaily(now);
    expect(first.slaEscalated).toBe(1);
    expect(first.quotesExpired).toBe(1);
    expect(first.completionRemindersSent).toBe(1);
    expect(txMock.vendorQuote.update).toHaveBeenCalledWith({
      where: { id: 'q-1' },
      data: { status: VendorQuoteStatus.EXPIRED },
    });
    expect(prismaMock.user.findMany).toHaveBeenCalledWith({
      where: { role: Role.PROPERTY_MANAGER, status: 'ACTIVE' },
      select: { email: true, staffProfile: { select: { name: true } } },
    });

    // Second run finds nothing un-escalated
    prismaMock.workOrder.findMany.mockResolvedValue([]);
    prismaMock.vendorQuote.findMany.mockResolvedValueOnce([]);
    const second = await service.runDaily(now);
    expect(second.slaEscalated).toBe(0);
    expect(second.quotesExpired).toBe(0);
    expect(second.completionRemindersSent).toBe(0);
  });
});
