import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceStatus, PaymentStatus, Prisma, Role } from '@prisma/client';
import { AuthenticatedUser, buildPaginatedResponse, PaginatedResponse } from '../common';
import { formatCalendarDate, parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';
import { BillingSettingsService } from './billing-settings.service';
import { TenantStatementPayload } from './billing-pdf.service';
import { INVOICE_SELECT, InvoiceView, PAYMENT_SELECT, PaymentView } from './billing.select';
import { ListInvoicesQueryDto } from './dto/list-invoices-query.dto';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto';

@Injectable()
export class BillingQueriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingSettingsService: BillingSettingsService,
  ) {}

  async listInvoices(
    query: ListInvoicesQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<InvoiceView>> {
    const leaseFilter: Prisma.LeaseWhereInput = {};
    const unitFilter: Prisma.UnitWhereInput = {};

    if (requester.role === Role.TENANT) {
      leaseFilter.tenant = { userId: requester.id, deletedAt: null };
    } else if (query.tenantId) {
      leaseFilter.tenantId = query.tenantId;
    }

    if (requester.role === Role.OWNER) {
      unitFilter.property = { owner: { userId: requester.id, deletedAt: null } };
      if (query.propertyId) {
        unitFilter.propertyId = query.propertyId;
      }
    } else if (query.propertyId) {
      unitFilter.propertyId = query.propertyId;
    }

    if (query.unitId) {
      leaseFilter.unitId = query.unitId;
    }
    if (Object.keys(unitFilter).length > 0) {
      leaseFilter.unit = unitFilter;
    }

    const where: Prisma.InvoiceWhereInput = {};
    if (Object.keys(leaseFilter).length > 0) {
      where.lease = leaseFilter;
    }
    if (query.leaseId) where.leaseId = query.leaseId;
    if (query.type) where.type = query.type;
    if (query.status) where.status = query.status;
    if (query.overdueOnly) {
      where.status = InvoiceStatus.OVERDUE;
      where.balance = { gt: 0 };
    }
    if (query.dueFrom || query.dueTo) {
      where.dueDate = {};
      if (query.dueFrom) where.dueDate.gte = parseCalendarDate(query.dueFrom);
      if (query.dueTo) where.dueDate.lte = parseCalendarDate(query.dueTo);
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: Prisma.InvoiceOrderByWithRelationInput = { [query.sortBy]: query.sortOrder };

    const [data, total] = await Promise.all([
      this.prisma.invoice.findMany({
        where,
        select: INVOICE_SELECT,
        orderBy,
        skip,
        take: query.limit,
      }),
      this.prisma.invoice.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async getInvoiceById(id: string, requester: AuthenticatedUser): Promise<InvoiceView> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
      select: INVOICE_SELECT,
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found.');
    }

    this.assertInvoiceReadAccess(invoice, requester);
    return invoice;
  }

  async listPayments(
    query: ListPaymentsQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<PaymentView>> {
    const where: Prisma.PaymentWhereInput = {};

    if (requester.role === Role.TENANT) {
      where.tenant = { userId: requester.id, deletedAt: null };
    } else if (query.tenantId) {
      where.tenantId = query.tenantId;
    }

    if (requester.role === Role.OWNER) {
      where.invoice = {
        lease: {
          unit: {
            property: {
              owner: { userId: requester.id, deletedAt: null },
              ...(query.propertyId ? { id: query.propertyId } : {}),
            },
          },
        },
      };
    } else if (query.propertyId) {
      where.invoice = {
        lease: {
          unit: { propertyId: query.propertyId },
        },
      };
    }

    if (query.method) where.method = query.method;
    if (query.fromDate || query.toDate) {
      where.paidAt = {};
      if (query.fromDate) where.paidAt.gte = parseCalendarDate(query.fromDate);
      if (query.toDate) where.paidAt.lte = parseCalendarDate(query.toDate);
    }

    const skip = (query.page - 1) * query.limit;

    const [data, total] = await Promise.all([
      this.prisma.payment.findMany({
        where,
        select: PAYMENT_SELECT,
        orderBy: [{ paidAt: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async getPaymentById(id: string, requester: AuthenticatedUser): Promise<PaymentView> {
    const payment = await this.prisma.payment.findUnique({
      where: { id },
      select: PAYMENT_SELECT,
    });

    if (!payment) {
      throw new NotFoundException('Payment not found.');
    }

    this.assertPaymentReadAccess(payment, requester);
    return payment;
  }

  async getTenantBalance(requester: AuthenticatedUser) {
    const tenant = await this.prisma.tenant.findFirst({
      where: { userId: requester.id, deletedAt: null },
      select: { id: true },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant profile not found.');
    }

    const [unpaidAgg, credits, settings] = await Promise.all([
      this.prisma.invoice.aggregate({
        where: {
          lease: { tenantId: tenant.id },
          status: { not: InvoiceStatus.VOID },
          balance: { gt: 0 },
        },
        _sum: { balance: true },
      }),
      this.prisma.tenantCredit.findMany({
        where: { tenantId: tenant.id, revokedAt: null },
        select: { amount: true, usedAmount: true },
      }),
      this.billingSettingsService.getSettings(),
    ]);

    const totalOwed = unpaidAgg._sum.balance ?? 0;
    const availableCredit = credits.reduce((sum, c) => sum + (c.amount - c.usedAmount), 0);

    return {
      tenantId: tenant.id,
      currency: settings.currency,
      totalOwed,
      availableCredit,
      netBalance: totalOwed - availableCredit,
    };
  }

  async getTenantStatement(
    tenantId: string,
    fromStr: string,
    toStr: string,
    requester: AuthenticatedUser,
  ): Promise<TenantStatementPayload> {
    const fromDate = parseCalendarDate(fromStr);
    const toDate = parseCalendarDate(toStr);
    if (toDate.getTime() < fromDate.getTime()) {
      throw new BadRequestException('to date must be on or after from date.');
    }

    const tenant = await this.prisma.tenant.findFirst({
      where: { id: tenantId, deletedAt: null },
      include: { user: { select: { email: true } } },
    });
    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    if (requester.role === Role.TENANT && tenant.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to access this statement.');
    }

    if (requester.role === Role.OWNER) {
      const sharedLease = await this.prisma.lease.findFirst({
        where: {
          tenantId: tenant.id,
          unit: { property: { owner: { userId: requester.id, deletedAt: null } } },
        },
        select: { id: true },
      });
      if (!sharedLease) {
        throw new ForbiddenException('You do not have permission to access this statement.');
      }
    }

    const [priorInvoicesAgg, priorPaymentsAgg, periodInvoices, periodPayments, credits, settings] =
      await Promise.all([
        this.prisma.invoice.aggregate({
          where: {
            lease: { tenantId: tenant.id },
            status: { not: InvoiceStatus.VOID },
            issueDate: { lt: fromDate },
          },
          _sum: { totalAmount: true },
        }),
        this.prisma.payment.aggregate({
          where: {
            tenantId: tenant.id,
            status: PaymentStatus.COMPLETED,
            paidAt: { lt: fromDate },
          },
          _sum: { amount: true },
        }),
        this.prisma.invoice.findMany({
          where: {
            lease: { tenantId: tenant.id },
            status: { not: InvoiceStatus.VOID },
            issueDate: { gte: fromDate, lte: toDate },
          },
          select: {
            issueDate: true,
            invoiceNumber: true,
            type: true,
            totalAmount: true,
          },
          orderBy: { issueDate: 'asc' },
        }),
        this.prisma.payment.findMany({
          where: {
            tenantId: tenant.id,
            status: PaymentStatus.COMPLETED,
            paidAt: { gte: fromDate, lte: toDate },
          },
          select: {
            paidAt: true,
            receiptNumber: true,
            method: true,
            amount: true,
          },
          orderBy: { paidAt: 'asc' },
        }),
        this.prisma.tenantCredit.findMany({
          where: { tenantId: tenant.id, revokedAt: null },
          select: { amount: true, usedAmount: true },
        }),
        this.billingSettingsService.getSettings(),
      ]);

    const openingBalance =
      (priorInvoicesAgg._sum.totalAmount ?? 0) - (priorPaymentsAgg._sum.amount ?? 0);

    const combined = [
      ...periodInvoices.map((inv) => ({
        date: formatCalendarDate(inv.issueDate),
        sortOrder: 0,
        type: 'INVOICE' as const,
        reference: inv.invoiceNumber,
        description: `${inv.type} invoice`,
        chargeAmount: inv.totalAmount,
        paymentAmount: 0,
      })),
      ...periodPayments.map((pay) => ({
        date: formatCalendarDate(pay.paidAt),
        sortOrder: 1,
        type: 'PAYMENT' as const,
        reference: pay.receiptNumber,
        description: `Payment (${pay.method})`,
        chargeAmount: 0,
        paymentAmount: pay.amount,
      })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.sortOrder - b.sortOrder);

    let runningBalance = openingBalance;
    const transactions = combined.map((entry) => {
      runningBalance += entry.chargeAmount - entry.paymentAmount;
      return {
        date: entry.date,
        type: entry.type,
        reference: entry.reference,
        description: entry.description,
        chargeAmount: entry.chargeAmount,
        paymentAmount: entry.paymentAmount,
        runningBalance,
      };
    });

    const availableCredit = credits.reduce((sum, c) => sum + (c.amount - c.usedAmount), 0);

    return {
      tenant: { id: tenant.id, name: tenant.name, email: tenant.user.email },
      fromDate: formatCalendarDate(fromDate),
      toDate: formatCalendarDate(toDate),
      currency: settings.currency,
      openingBalance,
      closingBalance: runningBalance,
      availableCredit,
      transactions,
    };
  }

  private assertInvoiceReadAccess(invoice: InvoiceView, requester: AuthenticatedUser): void {
    if (
      requester.role === Role.ADMIN ||
      requester.role === Role.ACCOUNTANT ||
      requester.role === Role.PROPERTY_MANAGER
    ) {
      return;
    }
    if (requester.role === Role.TENANT && invoice.lease.tenant.userId === requester.id) {
      return;
    }
    if (
      requester.role === Role.OWNER &&
      invoice.lease.unit.property.owner.userId === requester.id
    ) {
      return;
    }
    throw new ForbiddenException('You do not have permission to access this invoice.');
  }

  private assertPaymentReadAccess(payment: PaymentView, requester: AuthenticatedUser): void {
    if (
      requester.role === Role.ADMIN ||
      requester.role === Role.ACCOUNTANT ||
      requester.role === Role.PROPERTY_MANAGER
    ) {
      return;
    }
    if (requester.role === Role.TENANT && payment.tenant.userId === requester.id) {
      return;
    }
    if (
      requester.role === Role.OWNER &&
      payment.invoice.lease.unit.property.owner.userId === requester.id
    ) {
      return;
    }
    throw new ForbiddenException('You do not have permission to access this payment.');
  }
}
