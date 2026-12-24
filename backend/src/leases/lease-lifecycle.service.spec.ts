import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeaseReminderType, LeaseStatus, Prisma, Role } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { parseCalendarDate } from '../common/utils/date.util';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from '../units/units.service';
import { LeaseLifecycleService } from './lease-lifecycle.service';

describe('LeaseLifecycleService', () => {
  const txMock = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    lease: {
      findUnique: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
    leaseReminder: {
      create: jest.fn(),
    },
  };

  const prismaMock = {
    lease: {
      findMany: jest.fn(),
    },
    user: {
      findMany: jest.fn(),
    },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const auditMock = {
    log: jest.fn(),
  };

  const unitsMock = {
    setOccupancyStatus: jest.fn().mockResolvedValue(undefined),
  };

  const mailMock = {
    sendLeaseReminderEmail: jest.fn().mockResolvedValue(true),
  };

  function createService(enableManualJobs = true) {
    const configMock = {
      get: jest.fn((key: string) => {
        if (key === 'app') return { timezone: 'UTC', enableManualJobs };
        if (key === 'nodeEnv') return enableManualJobs ? 'development' : 'production';
        return undefined;
      }),
    };
    return new LeaseLifecycleService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      unitsMock as unknown as UnitsService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  }

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('expires past-endDate leases, keeps unit OCCUPIED when another active lease exists, marks EXPIRING, and sends reminders once', async () => {
    const service = createService(true);

    // 1. toExpire
    prismaMock.lease.findMany
      .mockResolvedValueOnce([
        {
          id: 'l-exp-1',
          unitId: 'u-shared',
          status: LeaseStatus.EXPIRING,
          endDate: parseCalendarDate('2027-01-31'),
        },
        {
          id: 'l-exp-2',
          unitId: 'u-solo',
          status: LeaseStatus.ACTIVE,
          endDate: parseCalendarDate('2027-01-31'),
        },
      ])
      // 2. toMarkExpiring
      .mockResolvedValueOnce([
        { id: 'l-soon', status: LeaseStatus.ACTIVE, endDate: parseCalendarDate('2027-03-20') },
      ])
      // 3. expiringLeases for reminders
      .mockResolvedValueOnce([
        {
          id: 'l-soon',
          endDate: parseCalendarDate('2027-03-20'),
          unit: { unitNumber: '101', property: { name: 'Oakwood' } },
          tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
          reminders: [],
        },
        {
          id: 'l-already-reminded',
          endDate: parseCalendarDate('2027-02-20'),
          unit: { unitNumber: '102', property: { name: 'Oakwood' } },
          tenant: { name: 'Liam', user: { email: 'liam@example.com' } },
          reminders: [{ type: LeaseReminderType.EXPIRY_30 }],
        },
      ]);

    prismaMock.user.findMany.mockResolvedValue([
      { email: 'mgr@example.com', role: Role.PROPERTY_MANAGER, staffProfile: { name: 'Jordan' } },
    ]);

    txMock.lease.findUnique
      .mockResolvedValueOnce({
        id: 'l-exp-1',
        unitId: 'u-shared',
        status: LeaseStatus.EXPIRING,
        endDate: parseCalendarDate('2027-01-31'),
      })
      .mockResolvedValueOnce({
        id: 'l-exp-2',
        unitId: 'u-solo',
        status: LeaseStatus.ACTIVE,
        endDate: parseCalendarDate('2027-01-31'),
      });
    // First expired lease shares unit with renewal -> 1 remaining; second has 0 remaining.
    txMock.lease.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    txMock.lease.updateMany.mockResolvedValueOnce({ count: 1 });
    txMock.leaseReminder.create.mockResolvedValueOnce({ id: 'rem-1' });

    const summary = await service.runDaily('2027-02-01');

    expect(summary).toEqual({
      runDate: '2027-02-01',
      movedToExpired: 2,
      movedToExpiring: 1,
      remindersSent: 1,
    });
    expect(unitsMock.setOccupancyStatus).toHaveBeenCalledTimes(1);
    expect(unitsMock.setOccupancyStatus).toHaveBeenCalledWith(txMock, 'u-solo', false, null);
    expect(mailMock.sendLeaseReminderEmail).toHaveBeenCalledTimes(2); // tenant + 1 manager
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ userId: null, action: AuditAction.LEASE_REMINDER_SENT }),
      txMock,
    );
  });

  it('skips duplicate reminder gracefully when P2002 unique violation occurs', async () => {
    const service = createService(true);
    prismaMock.lease.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'l-dup',
          endDate: parseCalendarDate('2027-02-20'),
          unit: { unitNumber: '101', property: { name: 'Oakwood' } },
          tenant: { name: 'Maya', user: { email: 'maya@example.com' } },
          reminders: [],
        },
      ]);
    prismaMock.user.findMany.mockResolvedValue([]);
    txMock.leaseReminder.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint', {
        code: 'P2002',
        clientVersion: '6.19.3',
      }),
    );

    const summary = await service.runDaily('2027-02-01');
    expect(summary.remindersSent).toBe(0);
    expect(mailMock.sendLeaseReminderEmail).not.toHaveBeenCalled();
  });

  it('forbids manual trigger when disabled in production', async () => {
    const service = createService(false);
    await expect(service.runManual('2027-02-01')).rejects.toThrow(ForbiddenException);
  });
});
