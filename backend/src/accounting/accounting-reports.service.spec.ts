import { AccountType, NormalBalance } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountingReportsService, toCsv } from './accounting-reports.service';
import { AccountsService } from './accounts.service';

describe('AccountingReportsService', () => {
  const prismaMock = {
    account: { findMany: jest.fn() },
    journalLine: { groupBy: jest.fn(), findMany: jest.fn(), aggregate: jest.fn() },
    invoice: { aggregate: jest.fn() },
  };
  const accountsMock = { findByCode: jest.fn() };

  let service: AccountingReportsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AccountingReportsService(
      prismaMock as unknown as PrismaService,
      accountsMock as unknown as AccountsService,
    );
  });

  it('computes balanced trial balance and matching balance sheet', async () => {
    prismaMock.account.findMany.mockResolvedValue([
      {
        id: 'a-cash',
        code: '1000',
        name: 'Cash',
        type: AccountType.ASSET,
        normalBalance: NormalBalance.DEBIT,
      },
      {
        id: 'a-ofp',
        code: '2000',
        name: 'Owner Funds',
        type: AccountType.LIABILITY,
        normalBalance: NormalBalance.CREDIT,
      },
      {
        id: 'a-fee',
        code: '4000',
        name: 'Mgmt Fee',
        type: AccountType.INCOME,
        normalBalance: NormalBalance.CREDIT,
      },
    ]);
    prismaMock.journalLine.groupBy.mockResolvedValue([
      { accountId: 'a-cash', _sum: { debit: 100000, credit: 0 } },
      { accountId: 'a-ofp', _sum: { debit: 8000, credit: 100000 } },
      { accountId: 'a-fee', _sum: { debit: 0, credit: 8000 } },
    ]);

    const tb = await service.getTrialBalance();
    expect(tb.isBalanced).toBe(true);
    expect(tb.totalDebits).toBe(108000);
    expect(tb.totalCredits).toBe(108000);

    const bs = await service.getBalanceSheet();
    expect(bs.isBalanced).toBe(true);
    expect(bs.totalAssets).toBe(100000);
    expect(bs.totalLiabilities).toBe(92000);
    expect(bs.currentPeriodEarnings).toBe(8000);
  });

  it('escapes RFC 4180 CSV cells properly', () => {
    const csv = toCsv(['code', 'name', 'amount'], [['4000', 'Fee, "Net"', 8000]]);
    expect(csv).toBe('code,name,amount\r\n4000,"Fee, ""Net""",8000');
  });
});
