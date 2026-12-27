import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FiscalPeriodStatus,
  JournalEntryStatus,
  JournalSourceType,
  NormalBalance,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { NumberSequenceService } from '../billing/number-sequence.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import { formatCalendarDate, parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import { CreateManualJournalEntryDto, ListJournalEntriesQueryDto } from './dto/accounting.dto';

export interface JournalLineInput {
  accountId: string;
  debit: number;
  credit: number;
  description?: string | null;
  propertyId?: string | null;
  tenantId?: string | null;
  ownerId?: string | null;
}

export interface PostJournalEntryInput {
  entryDate: Date | string;
  description: string;
  sourceType: JournalSourceType;
  sourceId: string;
  propertyId?: string | null;
  ownerId?: string | null;
  createdById?: string | null;
  reversesEntryId?: string | null;
  lines: JournalLineInput[];
  meta?: RequestMeta;
}

export const JOURNAL_ENTRY_SELECT = {
  id: true,
  entryNumber: true,
  entryDate: true,
  description: true,
  sourceType: true,
  sourceId: true,
  propertyId: true,
  ownerId: true,
  status: true,
  reversesEntryId: true,
  reversedByEntryId: true,
  createdById: true,
  createdAt: true,
  lines: {
    select: {
      id: true,
      accountId: true,
      debit: true,
      credit: true,
      description: true,
      propertyId: true,
      tenantId: true,
      ownerId: true,
      account: {
        select: {
          id: true,
          code: true,
          name: true,
          type: true,
          normalBalance: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.JournalEntrySelect;

export type JournalEntryView = Prisma.JournalEntryGetPayload<{
  select: typeof JOURNAL_ENTRY_SELECT;
}>;

@Injectable()
export class LedgerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly numberSequence: NumberSequenceService,
  ) {}

  /**
   * SOLE write path for double-entry journal entries and lines.
   * Enforces: >=2 lines, positive integer debit OR credit (never both),
   * exact balance (sum debits === sum credits), active accounts, and OPEN fiscal period.
   */
  async post(
    input: PostJournalEntryInput,
    externalTx?: Prisma.TransactionClient,
  ): Promise<JournalEntryView> {
    const entryDate = parseCalendarDate(input.entryDate);
    this.validateLines(input.lines);

    const run = async (tx: Prisma.TransactionClient): Promise<JournalEntryView> => {
      await this.assertPeriodOpen(tx, entryDate);

      const uniqueAccountIds = Array.from(new Set(input.lines.map((l) => l.accountId)));
      const accounts = await tx.account.findMany({
        where: { id: { in: uniqueAccountIds } },
        select: { id: true, code: true, isActive: true },
      });
      if (accounts.length !== uniqueAccountIds.length) {
        throw new NotFoundException('One or more referenced accounts do not exist.');
      }
      for (const acc of accounts) {
        if (!acc.isActive) {
          throw new BadRequestException(`Cannot post to inactive account ${acc.code}.`);
        }
      }

      const entryNumber = await this.numberSequence.nextJournalEntryNumber(
        tx,
        entryDate.getUTCFullYear(),
      );

      const created = await tx.journalEntry.create({
        data: {
          entryNumber,
          entryDate,
          description: input.description,
          sourceType: input.sourceType,
          sourceId: input.sourceId,
          propertyId: input.propertyId ?? null,
          ownerId: input.ownerId ?? null,
          status: JournalEntryStatus.POSTED,
          reversesEntryId: input.reversesEntryId ?? null,
          createdById: input.createdById ?? null,
          lines: {
            create: input.lines.map((line) => ({
              accountId: line.accountId,
              debit: line.debit,
              credit: line.credit,
              description: line.description ?? null,
              propertyId: line.propertyId ?? input.propertyId ?? null,
              tenantId: line.tenantId ?? null,
              ownerId: line.ownerId ?? input.ownerId ?? null,
            })),
          },
        },
        select: JOURNAL_ENTRY_SELECT,
      });

      await this.auditService.log(
        {
          userId: input.createdById ?? null,
          action: AuditAction.JOURNAL_ENTRY_POSTED,
          entity: 'JournalEntry',
          entityId: created.id,
          after: {
            entryNumber: created.entryNumber,
            sourceType: created.sourceType,
            sourceId: created.sourceId,
            entryDate: formatCalendarDate(entryDate),
            lineCount: created.lines.length,
          },
          ipAddress: input.meta?.ipAddress,
          userAgent: input.meta?.userAgent,
        },
        tx,
      );

      return created;
    };

    return externalTx ? run(externalTx) : this.prisma.$transaction(run);
  }

  /**
   * Idempotent wrapper around `post()`: returns the existing entry if (sourceType, sourceId)
   * was already posted (safe under duplicate event delivery and reconciliation retries).
   */
  async postIdempotent(
    input: PostJournalEntryInput,
    externalTx?: Prisma.TransactionClient,
  ): Promise<{ entry: JournalEntryView; created: boolean }> {
    const client = externalTx ?? this.prisma;
    const existing = await client.journalEntry.findUnique({
      where: {
        sourceType_sourceId: {
          sourceType: input.sourceType,
          sourceId: input.sourceId,
        },
      },
      select: JOURNAL_ENTRY_SELECT,
    });
    if (existing) {
      return { entry: existing, created: false };
    }

    try {
      const entry = await this.post(input, externalTx);
      return { entry, created: true };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const retry = await client.journalEntry.findUniqueOrThrow({
          where: {
            sourceType_sourceId: {
              sourceType: input.sourceType,
              sourceId: input.sourceId,
            },
          },
          select: JOURNAL_ENTRY_SELECT,
        });
        return { entry: retry, created: false };
      }
      throw error;
    }
  }

  async postManualEntry(
    dto: CreateManualJournalEntryDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<JournalEntryView> {
    return this.post({
      entryDate: dto.entryDate,
      description: dto.description,
      sourceType: JournalSourceType.MANUAL,
      sourceId: randomUUID(),
      propertyId: dto.propertyId ?? null,
      ownerId: dto.ownerId ?? null,
      createdById: requester.id,
      lines: dto.lines.map((l) => ({
        accountId: l.accountId,
        debit: l.debit,
        credit: l.credit,
        description: l.description ?? null,
        propertyId: l.propertyId ?? dto.propertyId ?? null,
        tenantId: l.tenantId ?? null,
        ownerId: l.ownerId ?? dto.ownerId ?? null,
      })),
      meta,
    });
  }

  /**
   * Reverses a POSTED journal entry once by creating an equal-and-opposite entry.
   * Respects append-only rules and rejects double reversals.
   */
  async reverseEntry(
    entryId: string,
    reason: string,
    entryDateInput: Date | string,
    actorUserId: string | null,
    options?: {
      sourceType?: JournalSourceType;
      sourceId?: string;
      meta?: RequestMeta;
    },
    externalTx?: Prisma.TransactionClient,
  ): Promise<JournalEntryView> {
    const run = async (tx: Prisma.TransactionClient): Promise<JournalEntryView> => {
      const original = await tx.journalEntry.findUnique({
        where: { id: entryId },
        include: { lines: true },
      });
      if (!original) {
        throw new NotFoundException('Journal entry not found.');
      }
      if (original.status === JournalEntryStatus.REVERSED || original.reversedByEntryId) {
        throw new ConflictException('Journal entry has already been reversed.');
      }

      const reversalSourceType = options?.sourceType ?? JournalSourceType.REVERSAL;
      const reversalSourceId = options?.sourceId ?? original.id;

      const reversal = await this.post(
        {
          entryDate: entryDateInput,
          description: `Reversal of ${original.entryNumber}: ${reason}`,
          sourceType: reversalSourceType,
          sourceId: reversalSourceId,
          propertyId: original.propertyId,
          ownerId: original.ownerId,
          createdById: actorUserId,
          reversesEntryId: original.id,
          lines: original.lines.map((line) => ({
            accountId: line.accountId,
            debit: line.credit,
            credit: line.debit,
            description: `Reversal: ${line.description ?? original.description}`,
            propertyId: line.propertyId,
            tenantId: line.tenantId,
            ownerId: line.ownerId,
          })),
          meta: options?.meta,
        },
        tx,
      );

      await tx.journalEntry.update({
        where: { id: original.id },
        data: {
          status: JournalEntryStatus.REVERSED,
          reversedByEntryId: reversal.id,
        },
      });

      await this.auditService.log(
        {
          userId: actorUserId,
          action: AuditAction.JOURNAL_ENTRY_REVERSED,
          entity: 'JournalEntry',
          entityId: original.id,
          before: { status: JournalEntryStatus.POSTED },
          after: {
            status: JournalEntryStatus.REVERSED,
            reversedByEntryId: reversal.id,
            reason,
          },
          ipAddress: options?.meta?.ipAddress,
          userAgent: options?.meta?.userAgent,
        },
        tx,
      );

      return reversal;
    };

    return externalTx ? run(externalTx) : this.prisma.$transaction(run);
  }

  async findAllEntries(
    query: ListJournalEntriesQueryDto,
  ): Promise<PaginatedResponse<JournalEntryView>> {
    const where: Prisma.JournalEntryWhereInput = {};
    if (query.sourceType) where.sourceType = query.sourceType;
    if (query.propertyId) where.propertyId = query.propertyId;
    if (query.ownerId) where.ownerId = query.ownerId;
    if (query.accountId) {
      where.lines = { some: { accountId: query.accountId } };
    }
    if (query.from || query.to) {
      where.entryDate = {};
      if (query.from) where.entryDate.gte = parseCalendarDate(query.from);
      if (query.to) where.entryDate.lte = parseCalendarDate(query.to);
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { entryNumber: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const [data, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where,
        select: JOURNAL_ENTRY_SELECT,
        orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.journalEntry.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async findOneEntry(id: string): Promise<JournalEntryView> {
    const entry = await this.prisma.journalEntry.findUnique({
      where: { id },
      select: JOURNAL_ENTRY_SELECT,
    });
    if (!entry) {
      throw new NotFoundException('Journal entry not found.');
    }
    return entry;
  }

  async getAccountLedger(accountId: string, fromStr?: string, toStr?: string) {
    const account = await this.prisma.account.findUnique({ where: { id: accountId } });
    if (!account) {
      throw new NotFoundException('Account not found.');
    }

    const fromDate = fromStr ? parseCalendarDate(fromStr) : null;
    const toDate = toStr ? parseCalendarDate(toStr) : null;

    const deltaForLine = (debit: number, credit: number): number =>
      account.normalBalance === NormalBalance.DEBIT ? debit - credit : credit - debit;

    let openingBalance = 0;
    if (fromDate) {
      const priorAgg = await this.prisma.journalLine.aggregate({
        where: {
          accountId,
          entry: { entryDate: { lt: fromDate } },
        },
        _sum: { debit: true, credit: true },
      });
      openingBalance = deltaForLine(priorAgg._sum.debit ?? 0, priorAgg._sum.credit ?? 0);
    }

    const entryDateFilter: Prisma.DateTimeFilter = {};
    if (fromDate) entryDateFilter.gte = fromDate;
    if (toDate) entryDateFilter.lte = toDate;

    const lines = await this.prisma.journalLine.findMany({
      where: {
        accountId,
        ...(fromDate || toDate ? { entry: { entryDate: entryDateFilter } } : {}),
      },
      include: {
        entry: {
          select: {
            id: true,
            entryNumber: true,
            entryDate: true,
            description: true,
            sourceType: true,
            status: true,
          },
        },
      },
      orderBy: [{ entry: { entryDate: 'asc' } }, { createdAt: 'asc' }],
    });

    let runningBalance = openingBalance;
    const rows = lines.map((line) => {
      runningBalance += deltaForLine(line.debit, line.credit);
      return {
        lineId: line.id,
        entryId: line.entry.id,
        entryNumber: line.entry.entryNumber,
        entryDate: formatCalendarDate(line.entry.entryDate),
        sourceType: line.entry.sourceType,
        description: line.description ?? line.entry.description,
        debit: line.debit,
        credit: line.credit,
        runningBalance,
      };
    });

    return {
      account: {
        id: account.id,
        code: account.code,
        name: account.name,
        type: account.type,
        normalBalance: account.normalBalance,
      },
      from: fromStr ?? null,
      to: toStr ?? null,
      openingBalance,
      closingBalance: runningBalance,
      lines: rows,
    };
  }

  private validateLines(lines: JournalLineInput[]): void {
    if (!lines || lines.length < 2) {
      throw new BadRequestException('A journal entry must contain at least 2 lines.');
    }

    let totalDebit = 0;
    let totalCredit = 0;

    for (const line of lines) {
      if (!Number.isInteger(line.debit) || !Number.isInteger(line.credit)) {
        throw new BadRequestException('Journal line amounts must be integer minor units (cents).');
      }
      if (line.debit < 0 || line.credit < 0) {
        throw new BadRequestException('Journal line amounts must be non-negative.');
      }
      const hasDebit = line.debit > 0;
      const hasCredit = line.credit > 0;
      if (hasDebit === hasCredit) {
        throw new BadRequestException(
          'Each journal line must have either debit > 0 or credit > 0 (never both or neither).',
        );
      }
      totalDebit += line.debit;
      totalCredit += line.credit;
    }

    if (totalDebit !== totalCredit) {
      throw new BadRequestException(
        `Journal entry is unbalanced: total debits (${totalDebit}) !== total credits (${totalCredit}).`,
      );
    }
  }

  private async assertPeriodOpen(tx: Prisma.TransactionClient, entryDate: Date): Promise<void> {
    const year = entryDate.getUTCFullYear();
    const month = entryDate.getUTCMonth() + 1;

    const existing = await tx.fiscalPeriod.findUnique({
      where: { year_month: { year, month } },
    });

    if (existing && existing.status === FiscalPeriodStatus.CLOSED) {
      throw new ConflictException(
        `Fiscal period ${year}-${String(month).padStart(2, '0')} is CLOSED. Post a reversal in an open period or reopen the period.`,
      );
    }

    if (!existing) {
      await tx.fiscalPeriod.create({
        data: { year, month, status: FiscalPeriodStatus.OPEN },
      });
    }
  }
}
