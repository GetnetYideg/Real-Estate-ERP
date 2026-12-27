import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  LateFeeOwnership,
  ManagementFeeType,
  OwnerStatementLineType,
  OwnerStatementStatus,
  PayoutMethod,
  Role,
  UserStatus,
} from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { NumberSequenceService } from '../billing/number-sequence.service';
import { AuthenticatedUser } from '../common';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccountingSettingsService } from './accounting-settings.service';
import { AccountsService } from './accounts.service';
import { LedgerService } from './ledger.service';
import { OwnerStatementsService } from './owner-statements.service';

const accountant: AuthenticatedUser = {
  id: 'acct-1',
  email: 'acct@example.com',
  role: Role.ACCOUNTANT,
  status: UserStatus.ACTIVE,
};

describe('OwnerStatementsService', () => {
  const txMock = {
    $queryRaw: jest.fn(),
    ownerStatement: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    ownerStatementLine: { deleteMany: jest.fn(), createMany: jest.fn(), findMany: jest.fn() },
    statementSourceLink: { updateMany: jest.fn(), findMany: jest.fn(), createMany: jest.fn() },
    property: { findMany: jest.fn() },
    payment: { findMany: jest.fn() },
    expense: { findMany: jest.fn() },
    payout: { aggregate: jest.fn(), create: jest.fn() },
  };
  const prismaMock = {
    owner: { findMany: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const auditMock = { log: jest.fn() };
  const seqMock = {
    nextOwnerStatementNumber: jest.fn().mockResolvedValue('STMT-2026-000001'),
    nextPayoutNumber: jest.fn().mockResolvedValue('PAY-2026-000001'),
  };
  const accountsMock = { findByCode: jest.fn().mockResolvedValue({ id: 'acc-1' }) };
  const ledgerMock = { post: jest.fn(), postIdempotent: jest.fn() };
  const accSettingsMock = {
    getSettings: jest.fn().mockResolvedValue({ lateFeeOwnership: LateFeeOwnership.COMPANY }),
  };
  const billingSettingsMock = { getSettings: jest.fn().mockResolvedValue({ currency: 'USD' }) };
  const mailMock = { sendOwnerStatementFinalizedEmail: jest.fn().mockResolvedValue(true) };
  const configMock = {
    get: jest.fn((k: string) => (k === 'app' ? { timezone: 'UTC', locale: 'en-US' } : 'test')),
  };

  let service: OwnerStatementsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OwnerStatementsService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      seqMock as unknown as NumberSequenceService,
      accountsMock as unknown as AccountsService,
      ledgerMock as unknown as LedgerService,
      accSettingsMock as unknown as AccountingSettingsService,
      billingSettingsMock as unknown as BillingSettingsService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('rounds awkward percentage fee (8.33%) once per property and produces carry-forward when net < 0', async () => {
    prismaMock.owner.findMany.mockResolvedValueOnce([{ id: 'o-1' }]);
    txMock.ownerStatement.findFirst
      .mockResolvedValueOnce(null) // no existing draft
      .mockResolvedValueOnce({
        id: 'prev-1',
        statementNumber: 'STMT-PREV',
        carriedForwardOut: -20000,
      });
    txMock.ownerStatement.create.mockResolvedValueOnce({ id: 'st-1' });
    txMock.property.findMany.mockResolvedValueOnce([
      {
        id: 'p-1',
        name: 'Oakwood',
        managementFeeType: ManagementFeeType.PERCENTAGE,
        managementFeeValue: 833,
      },
    ]);
    txMock.statementSourceLink.findMany.mockResolvedValueOnce([]);
    txMock.payment.findMany
      .mockResolvedValueOnce([
        {
          id: 'pay-1',
          receiptNumber: 'RCP-1',
          amount: 100000,
          paidAt: new Date('2026-11-05'),
          sourceCredits: [],
          invoice: { lateFeeAmount: 0, lease: { unit: { propertyId: 'p-1', unitNumber: '101' } } },
        },
      ])
      .mockResolvedValueOnce([]); // no reversals
    txMock.expense.findMany.mockResolvedValueOnce([
      {
        id: 'exp-1',
        propertyId: 'p-1',
        category: 'PLUMBING',
        description: 'Major sewer repair',
        amount: 95000,
        expenseDate: new Date('2026-11-10'),
      },
    ]);

    const capturedLines: Array<{ type: OwnerStatementLineType; amount: number }> = [];
    txMock.ownerStatementLine.createMany.mockImplementationOnce(
      ({ data }: { data: Array<{ type: OwnerStatementLineType; amount: number }> }) => {
        capturedLines.push(...data);
        return Promise.resolve({ count: data.length });
      },
    );
    txMock.ownerStatementLine.findMany.mockImplementationOnce(() => Promise.resolve(capturedLines));
    txMock.ownerStatement.update.mockImplementationOnce(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: 'st-1', statementNumber: 'STMT-2026-000001', ...data }),
    );

    const [stmt] = await service.generateStatements(
      { ownerId: 'o-1', periodStart: '2026-11-01', periodEnd: '2026-11-30' },
      accountant,
    );

    // 100000 * 833 / 10000 = 8330 ($83.30)
    expect(stmt.grossRent).toBe(100000);
    expect(stmt.managementFee).toBe(8330);
    expect(stmt.expensesDeducted).toBe(95000);
    expect(stmt.carriedForwardIn).toBe(-20000);
    // rawNet = 100000 - 8330 - 95000 - 20000 = -23330
    expect(stmt.netPayout).toBe(0);
    expect(stmt.carriedForwardOut).toBe(-23330);
  });

  it('rejects payout exceeding remaining unpaid net on a FINALIZED statement', async () => {
    txMock.ownerStatement.findUnique.mockResolvedValueOnce({
      id: 'st-1',
      ownerId: 'o-1',
      status: OwnerStatementStatus.FINALIZED,
      netPayout: 50000,
    });
    txMock.payout.aggregate.mockResolvedValueOnce({ _sum: { amount: 30000 } });

    await expect(
      service.recordPayout(
        'st-1',
        { amount: 25000, method: PayoutMethod.BANK_TRANSFER, paidAt: '2026-12-05' },
        accountant,
      ),
    ).rejects.toThrow(ConflictException);
  });
});
