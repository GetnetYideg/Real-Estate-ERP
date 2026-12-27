import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  FiscalPeriod,
  FiscalPeriodStatus,
  JournalSourceType,
  OwnerStatementStatus,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class FiscalPeriodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(): Promise<FiscalPeriod[]> {
    return this.prisma.fiscalPeriod.findMany({
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
  }

  async closePeriod(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<FiscalPeriod> {
    const period = await this.prisma.fiscalPeriod.findUnique({ where: { id } });
    if (!period) {
      throw new NotFoundException('Fiscal period not found.');
    }
    if (period.status === FiscalPeriodStatus.CLOSED) {
      throw new ConflictException('Fiscal period is already CLOSED.');
    }

    const periodStart = new Date(Date.UTC(period.year, period.month - 1, 1));
    const periodEnd = new Date(Date.UTC(period.year, period.month, 0));

    // Block closing if any DRAFT owner statement overlaps this period
    const draftStatements = await this.prisma.ownerStatement.count({
      where: {
        status: OwnerStatementStatus.DRAFT,
        periodStart: { lte: periodEnd },
        periodEnd: { gte: periodStart },
      },
    });
    if (draftStatements > 0) {
      throw new ConflictException(
        `Cannot close fiscal period with ${draftStatements} DRAFT owner statement(s). Finalize or void them first.`,
      );
    }

    // Block closing if any unposted invoices, payments, or expenses fall inside this period
    const [invoices, payments, expenses] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { issueDate: { gte: periodStart, lte: periodEnd } },
        select: { id: true },
      }),
      this.prisma.payment.findMany({
        where: { paidAt: { gte: periodStart, lte: periodEnd } },
        select: { id: true },
      }),
      this.prisma.expense.findMany({
        where: { expenseDate: { gte: periodStart, lte: periodEnd } },
        select: { id: true },
      }),
    ]);

    const checkMissing = async (sourceType: JournalSourceType, ids: string[]): Promise<number> => {
      if (ids.length === 0) return 0;
      const posted = await this.prisma.journalEntry.count({
        where: { sourceType, sourceId: { in: ids } },
      });
      return ids.length - posted;
    };

    const unpostedCount =
      (await checkMissing(
        JournalSourceType.INVOICE,
        invoices.map((i) => i.id),
      )) +
      (await checkMissing(
        JournalSourceType.PAYMENT,
        payments.map((p) => p.id),
      )) +
      (await checkMissing(
        JournalSourceType.EXPENSE,
        expenses.map((e) => e.id),
      ));

    if (unpostedCount > 0) {
      throw new ConflictException(
        `Cannot close fiscal period: ${unpostedCount} unposted source event(s) detected. Run ledger reconciliation first.`,
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const closed = await tx.fiscalPeriod.update({
        where: { id: period.id },
        data: {
          status: FiscalPeriodStatus.CLOSED,
          closedAt: new Date(),
          closedById: requester.id,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.FISCAL_PERIOD_CLOSED,
          entity: 'FiscalPeriod',
          entityId: closed.id,
          before: { status: FiscalPeriodStatus.OPEN },
          after: { status: FiscalPeriodStatus.CLOSED, year: closed.year, month: closed.month },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return closed;
    });
  }

  async reopenPeriod(
    id: string,
    reason: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<FiscalPeriod> {
    const period = await this.prisma.fiscalPeriod.findUnique({ where: { id } });
    if (!period) {
      throw new NotFoundException('Fiscal period not found.');
    }
    if (period.status === FiscalPeriodStatus.OPEN) {
      throw new ConflictException('Fiscal period is already OPEN.');
    }

    return this.prisma.$transaction(async (tx) => {
      const opened = await tx.fiscalPeriod.update({
        where: { id: period.id },
        data: {
          status: FiscalPeriodStatus.OPEN,
          closedAt: null,
          closedById: null,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.FISCAL_PERIOD_REOPENED,
          entity: 'FiscalPeriod',
          entityId: opened.id,
          before: { status: FiscalPeriodStatus.CLOSED },
          after: {
            status: FiscalPeriodStatus.OPEN,
            year: opened.year,
            month: opened.month,
            reason,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return opened;
    });
  }
}
