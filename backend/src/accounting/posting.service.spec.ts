import { CostBorneBy, InvoiceType, JournalSourceType, LateFeeOwnership } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AccountingSettingsService } from './accounting-settings.service';
import { AccountCode } from './accounts.constants';
import { AccountsService } from './accounts.service';
import { LedgerService } from './ledger.service';
import { PostingService } from './posting.service';

describe('PostingService', () => {
  const accountsByCode: Record<string, { id: string; code: string }> = Object.fromEntries(
    Object.values(AccountCode).map((code) => [code, { id: `acc-${code}`, code }]),
  );

  const prismaMock = {
    invoice: { findUnique: jest.fn() },
    payment: { findUnique: jest.fn() },
    expense: { findUnique: jest.fn() },
    deposit: { findUnique: jest.fn() },
    tenantCreditApplication: { findUnique: jest.fn() },
  };
  const accountsMock = {
    findByCode: jest.fn((code: string) => Promise.resolve(accountsByCode[code])),
  };
  const ledgerMock = {
    postIdempotent: jest.fn().mockResolvedValue({ entry: { id: 'je-1' }, created: true }),
    reverseEntry: jest.fn(),
  };
  const settingsMock = {
    getSettings: jest.fn().mockResolvedValue({ lateFeeOwnership: LateFeeOwnership.COMPANY }),
  };

  let service: PostingService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PostingService(
      prismaMock as unknown as PrismaService,
      accountsMock as unknown as AccountsService,
      ledgerMock as unknown as LedgerService,
      settingsMock as unknown as AccountingSettingsService,
    );
  });

  it('posts rent, deposit, and maintenance invoices to exact liability/income accounts', async () => {
    const mkInv = (type: InvoiceType, amount: number) => ({
      id: `inv-${type}`,
      invoiceNumber: `INV-${type}`,
      type,
      amount,
      issueDate: new Date('2026-12-01'),
      lease: {
        tenantId: 't-1',
        unit: { property: { id: 'p-1', ownerId: 'o-1' } },
      },
    });

    prismaMock.invoice.findUnique.mockResolvedValueOnce(mkInv(InvoiceType.RENT, 150000));
    await service.postInvoiceIssued('inv-RENT');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceType: JournalSourceType.INVOICE,
        lines: [
          expect.objectContaining({ accountId: 'acc-1100', debit: 150000, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-2000', debit: 0, credit: 150000 }),
        ],
      }),
      undefined,
    );

    prismaMock.invoice.findUnique.mockResolvedValueOnce(mkInv(InvoiceType.DEPOSIT, 150000));
    await service.postInvoiceIssued('inv-DEPOSIT');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-1100', debit: 150000, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-2100', debit: 0, credit: 150000 }),
        ],
      }),
      undefined,
    );

    prismaMock.invoice.findUnique.mockResolvedValueOnce(mkInv(InvoiceType.OTHER, 18500));
    await service.postInvoiceIssued('inv-OTHER');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-1100', debit: 18500, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-4200', debit: 0, credit: 18500 }),
        ],
      }),
      undefined,
    );
  });

  it('splits payment overpayment into Tenant Credits (2200)', async () => {
    prismaMock.payment.findUnique.mockResolvedValueOnce({
      id: 'pay-1',
      receiptNumber: 'RCP-1',
      method: 'BANK_TRANSFER',
      amount: 180000,
      paidAt: new Date('2026-12-05'),
      tenantId: 't-1',
      sourceCredits: [{ amount: 30000 }],
      invoice: {
        lease: { unit: { property: { id: 'p-1', ownerId: 'o-1' } } },
      },
    });

    await service.postPaymentRecorded('pay-1');
    expect(ledgerMock.postIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-1000', debit: 180000, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-1100', debit: 0, credit: 150000 }),
          expect.objectContaining({ accountId: 'acc-2200', debit: 0, credit: 30000 }),
        ],
      }),
      undefined,
    );
  });

  it('posts late fees to Late Fee Income (COMPANY) or Owner Funds Payable (OWNER)', async () => {
    prismaMock.invoice.findUnique.mockResolvedValue({
      id: 'inv-lf',
      invoiceNumber: 'INV-LF',
      lateFeeAmount: 5000,
      lateFeeAppliedAt: new Date('2026-12-10'),
      dueDate: new Date('2026-12-01'),
      lease: { tenantId: 't-1', unit: { property: { id: 'p-1', ownerId: 'o-1' } } },
      lines: [],
    });

    settingsMock.getSettings.mockResolvedValueOnce({ lateFeeOwnership: LateFeeOwnership.COMPANY });
    await service.postLateFeeApplied('inv-lf');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-1100', debit: 5000, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-4100', debit: 0, credit: 5000 }),
        ],
      }),
      undefined,
    );

    settingsMock.getSettings.mockResolvedValueOnce({ lateFeeOwnership: LateFeeOwnership.OWNER });
    await service.postLateFeeApplied('inv-lf');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-1100', debit: 5000, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-2000', debit: 0, credit: 5000 }),
        ],
      }),
      undefined,
    );
  });

  it('posts OWNER-borne expenses to Owner Funds Payable and COMPANY/TENANT to Maintenance Expense', async () => {
    prismaMock.expense.findUnique.mockResolvedValueOnce({
      id: 'exp-1',
      propertyId: 'p-1',
      category: 'PLUMBING',
      description: 'Pipe',
      amount: 24500,
      expenseDate: new Date('2026-12-10'),
      costBorneBy: CostBorneBy.OWNER,
      property: { id: 'p-1', ownerId: 'o-1' },
    });
    await service.postExpenseRecorded('exp-1');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-2000', debit: 24500, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-1000', debit: 0, credit: 24500 }),
        ],
      }),
      undefined,
    );

    prismaMock.expense.findUnique.mockResolvedValueOnce({
      id: 'exp-2',
      propertyId: 'p-1',
      category: 'GENERAL',
      description: 'Lock',
      amount: 9500,
      expenseDate: new Date('2026-12-10'),
      costBorneBy: CostBorneBy.COMPANY,
      property: { id: 'p-1', ownerId: 'o-1' },
    });
    await service.postExpenseRecorded('exp-2');
    expect(ledgerMock.postIdempotent).toHaveBeenLastCalledWith(
      expect.objectContaining({
        lines: [
          expect.objectContaining({ accountId: 'acc-5000', debit: 9500, credit: 0 }),
          expect.objectContaining({ accountId: 'acc-1000', debit: 0, credit: 9500 }),
        ],
      }),
      undefined,
    );
  });
});
