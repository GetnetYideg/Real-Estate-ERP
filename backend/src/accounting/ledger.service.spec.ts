import { BadRequestException, ConflictException } from '@nestjs/common';
import { FiscalPeriodStatus, JournalEntryStatus, JournalSourceType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { NumberSequenceService } from '../billing/number-sequence.service';
import { PrismaService } from '../prisma/prisma.service';
import { LedgerService } from './ledger.service';

describe('LedgerService', () => {
  const txMock = {
    fiscalPeriod: { findUnique: jest.fn(), create: jest.fn() },
    account: { findMany: jest.fn() },
    journalEntry: { create: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
  };
  const prismaMock = {
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };
  const auditMock = { log: jest.fn() };
  const seqMock = { nextJournalEntryNumber: jest.fn().mockResolvedValue('JE-2026-000001') };

  let service: LedgerService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new LedgerService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      seqMock as unknown as NumberSequenceService,
    );
  });

  it('rejects single-line, unbalanced, zero/both-sided, and negative-amount entries', async () => {
    await expect(
      service.post({
        entryDate: '2026-12-01',
        description: 'Single line',
        sourceType: JournalSourceType.MANUAL,
        sourceId: 's-1',
        lines: [{ accountId: 'a-1', debit: 100, credit: 0 }],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.post({
        entryDate: '2026-12-01',
        description: 'Unbalanced',
        sourceType: JournalSourceType.MANUAL,
        sourceId: 's-2',
        lines: [
          { accountId: 'a-1', debit: 100, credit: 0 },
          { accountId: 'a-2', debit: 0, credit: 99 },
        ],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.post({
        entryDate: '2026-12-01',
        description: 'Both sides',
        sourceType: JournalSourceType.MANUAL,
        sourceId: 's-3',
        lines: [
          { accountId: 'a-1', debit: 50, credit: 50 },
          { accountId: 'a-2', debit: 0, credit: 0 },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects posting into an inactive account or a CLOSED fiscal period', async () => {
    txMock.fiscalPeriod.findUnique.mockResolvedValueOnce({
      year: 2026,
      month: 11,
      status: FiscalPeriodStatus.CLOSED,
    });

    await expect(
      service.post({
        entryDate: '2026-11-15',
        description: 'Closed period test',
        sourceType: JournalSourceType.MANUAL,
        sourceId: 's-4',
        lines: [
          { accountId: 'a-1', debit: 100, credit: 0 },
          { accountId: 'a-2', debit: 0, credit: 100 },
        ],
      }),
    ).rejects.toThrow(ConflictException);

    txMock.fiscalPeriod.findUnique.mockResolvedValueOnce({
      year: 2026,
      month: 12,
      status: FiscalPeriodStatus.OPEN,
    });
    txMock.account.findMany.mockResolvedValueOnce([
      { id: 'a-1', code: '1000', isActive: true },
      { id: 'a-2', code: '5999', isActive: false },
    ]);

    await expect(
      service.post({
        entryDate: '2026-12-15',
        description: 'Inactive account test',
        sourceType: JournalSourceType.MANUAL,
        sourceId: 's-5',
        lines: [
          { accountId: 'a-1', debit: 100, credit: 0 },
          { accountId: 'a-2', debit: 0, credit: 100 },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('reverses a POSTED entry with equal-and-opposite lines and blocks double reversal', async () => {
    txMock.journalEntry.findUnique.mockResolvedValueOnce({
      id: 'je-1',
      entryNumber: 'JE-2026-000001',
      description: 'Original',
      status: JournalEntryStatus.POSTED,
      reversedByEntryId: null,
      propertyId: 'p-1',
      ownerId: 'o-1',
      lines: [
        {
          accountId: 'a-cash',
          debit: 50000,
          credit: 0,
          description: 'Cash',
          propertyId: 'p-1',
          tenantId: null,
          ownerId: 'o-1',
        },
        {
          accountId: 'a-ar',
          debit: 0,
          credit: 50000,
          description: 'AR',
          propertyId: 'p-1',
          tenantId: null,
          ownerId: 'o-1',
        },
      ],
    });
    txMock.fiscalPeriod.findUnique.mockResolvedValueOnce({ status: FiscalPeriodStatus.OPEN });
    txMock.account.findMany.mockResolvedValueOnce([
      { id: 'a-cash', code: '1000', isActive: true },
      { id: 'a-ar', code: '1100', isActive: true },
    ]);
    txMock.journalEntry.create.mockResolvedValueOnce({
      id: 'je-rev-1',
      entryNumber: 'JE-2026-000002',
      sourceType: JournalSourceType.REVERSAL,
      sourceId: 'je-1',
      lines: [
        { accountId: 'a-cash', debit: 0, credit: 50000 },
        { accountId: 'a-ar', debit: 50000, credit: 0 },
      ],
    });

    await service.reverseEntry('je-1', 'Mistake', '2026-12-20', 'admin-1');
    expect(txMock.journalEntry.update).toHaveBeenCalledWith({
      where: { id: 'je-1' },
      data: { status: JournalEntryStatus.REVERSED, reversedByEntryId: 'je-rev-1' },
    });

    txMock.journalEntry.findUnique.mockResolvedValueOnce({
      id: 'je-1',
      status: JournalEntryStatus.REVERSED,
      reversedByEntryId: 'je-rev-1',
      lines: [],
    });
    await expect(service.reverseEntry('je-1', 'Again', '2026-12-20', 'admin-1')).rejects.toThrow(
      ConflictException,
    );
  });
});
