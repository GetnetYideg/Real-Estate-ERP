import { BadRequestException } from '@nestjs/common';
import { LateFeeType, Role, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';

describe('BillingSettingsService', () => {
  const admin: AuthenticatedUser = {
    id: 'admin-1',
    email: 'admin@example.com',
    role: Role.ADMIN,
    status: UserStatus.ACTIVE,
  };

  const defaultRow = {
    id: 'default',
    gracePeriodDays: 5,
    lateFeeType: LateFeeType.FLAT,
    lateFeeValue: 5000,
    lateFeeCap: 15000,
    invoiceLeadDays: 5,
    currency: 'USD',
    invoiceNumberPrefix: 'INV',
    receiptNumberPrefix: 'RCP',
    exemptDepositFromLateFee: true,
    overpaymentAsCredit: true,
  };

  const txMock = {
    billingSettings: { update: jest.fn() },
  };
  const prismaMock = {
    billingSettings: { upsert: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const auditMock = { log: jest.fn() };

  let service: BillingSettingsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new BillingSettingsService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
    );
  });

  it('rejects PERCENTAGE lateFeeValue above 10000 basis points', async () => {
    prismaMock.billingSettings.upsert.mockResolvedValue(defaultRow);
    await expect(
      service.updateSettings({ lateFeeType: LateFeeType.PERCENTAGE, lateFeeValue: 10001 }, admin),
    ).rejects.toThrow(BadRequestException);
  });

  it('updates settings and writes audit log with before/after', async () => {
    prismaMock.billingSettings.upsert.mockResolvedValue(defaultRow);
    txMock.billingSettings.update.mockResolvedValue({ ...defaultRow, gracePeriodDays: 7 });

    const updated = await service.updateSettings({ gracePeriodDays: 7 }, admin);

    expect(updated.gracePeriodDays).toBe(7);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AuditAction.BILLING_SETTINGS_UPDATED,
        before: expect.objectContaining({ gracePeriodDays: 5 }) as Record<string, unknown>,
        after: expect.objectContaining({ gracePeriodDays: 7 }) as Record<string, unknown>,
      }),
      txMock,
    );
  });
});
