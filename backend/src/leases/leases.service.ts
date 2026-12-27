import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DepositStatus, InvoiceType, LeaseStatus, Prisma, Role, UnitStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { BillingEvent, InvoiceIssuedEvent } from '../billing/billing.events';
import { InvoiceGenerationService } from '../billing/invoice-generation.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  isPostgresExclusionViolation,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import {
  addDays,
  addMonths,
  formatCalendarDate,
  formatMoneyMinorUnits,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from '../units/units.service';
import { CreateLeaseDto } from './dto/create-lease.dto';
import { ListLeasesQueryDto } from './dto/list-leases-query.dto';
import { RenewLeaseDto } from './dto/renew-lease.dto';
import { TerminateLeaseDto } from './dto/terminate-lease.dto';
import { UpdateLeaseDto } from './dto/update-lease.dto';
import { assertLeaseTransition, OCCUPYING_LEASE_STATUSES } from './lease-transitions';
import { LEASE_SELECT, LeaseView } from './leases.select';

@Injectable()
export class LeasesService {
  protected readonly timezone: string;
  protected readonly locale: string;
  protected readonly maxFutureActivationDays: number;
  protected readonly maxBackdatedTerminationDays: number;

  constructor(
    protected readonly prisma: PrismaService,
    protected readonly auditService: AuditService,
    protected readonly configService: ConfigService,
    protected readonly unitsService: UnitsService,
    protected readonly mailService: MailService,
    protected readonly invoiceGenerationService: InvoiceGenerationService,
    protected readonly eventEmitter: EventEmitter2,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    const leases = this.configService.get<AppConfig['leases']>('leases');
    this.timezone = app?.timezone ?? 'UTC';
    this.locale = app?.locale ?? 'en-US';
    this.maxFutureActivationDays = leases?.maxFutureActivationDays ?? 7;
    this.maxBackdatedTerminationDays = leases?.maxBackdatedTerminationDays ?? 30;
  }

  async create(
    dto: CreateLeaseDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<LeaseView> {
    const startDate = parseCalendarDate(dto.startDate);
    const endDate = parseCalendarDate(dto.endDate);
    this.validateLeaseTerm(startDate, endDate);

    const [unit, tenant] = await Promise.all([
      this.prisma.unit.findFirst({
        where: { id: dto.unitId, deletedAt: null, property: { deletedAt: null } },
        select: { id: true, status: true },
      }),
      this.prisma.tenant.findFirst({
        where: { id: dto.tenantId, deletedAt: null },
        select: { id: true },
      }),
    ]);

    if (!unit) {
      throw new NotFoundException('Unit not found.');
    }
    if (unit.status === UnitStatus.UNDER_MAINTENANCE) {
      throw new BadRequestException(
        'Cannot create a lease for a unit currently UNDER_MAINTENANCE.',
      );
    }
    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    return this.prisma.$transaction(async (tx) => {
      const lease = await tx.lease.create({
        data: {
          unitId: dto.unitId,
          tenantId: dto.tenantId,
          startDate,
          endDate,
          rentAmount: dto.rentAmount,
          depositAmount: dto.depositAmount,
          billingDay: dto.billingDay,
          currency: dto.currency ?? 'USD',
          status: LeaseStatus.DRAFT,
          terms: dto.terms ?? null,
          createdById: requester.id,
        },
        select: LEASE_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.LEASE_CREATED,
          entity: 'Lease',
          entityId: lease.id,
          after: {
            unitId: lease.unitId,
            tenantId: lease.tenantId,
            startDate: formatCalendarDate(lease.startDate),
            endDate: formatCalendarDate(lease.endDate),
            rentAmount: lease.rentAmount,
            depositAmount: lease.depositAmount,
            billingDay: lease.billingDay,
            currency: lease.currency,
            status: lease.status,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return lease;
    });
  }

  async findAll(
    query: ListLeasesQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<LeaseView>> {
    const where: Prisma.LeaseWhereInput = {};

    if (requester.role === Role.TENANT) {
      where.tenant = { userId: requester.id, deletedAt: null };
    } else if (requester.role === Role.OWNER) {
      where.unit = { property: { owner: { userId: requester.id, deletedAt: null } } };
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.unitId) {
      where.unitId = query.unitId;
    }

    if (query.tenantId && requester.role !== Role.TENANT) {
      where.tenantId = query.tenantId;
    }

    if (query.propertyId) {
      if (requester.role === Role.OWNER) {
        where.unit = {
          propertyId: query.propertyId,
          property: { owner: { userId: requester.id, deletedAt: null } },
        };
      } else {
        where.unit = { propertyId: query.propertyId };
      }
    }

    if (query.expiringWithinDays !== undefined) {
      const today = getTodayCalendarDate(this.timezone);
      const horizon = addDays(today, query.expiringWithinDays);
      where.status = { in: [...OCCUPYING_LEASE_STATUSES] };
      where.endDate = { gte: today, lte: horizon };
    }

    if (query.fromDate) {
      const from = parseCalendarDate(query.fromDate);
      where.endDate = { ...(where.endDate as Prisma.DateTimeFilter | undefined), gte: from };
    }

    if (query.toDate) {
      const to = parseCalendarDate(query.toDate);
      where.startDate = { lte: to };
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: Prisma.LeaseOrderByWithRelationInput = {
      [query.sortBy]: query.sortOrder,
    };

    const [data, total] = await Promise.all([
      this.prisma.lease.findMany({
        where,
        select: LEASE_SELECT,
        orderBy,
        skip,
        take: query.limit,
      }),
      this.prisma.lease.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async findOne(id: string, requester: AuthenticatedUser): Promise<LeaseView> {
    const lease = await this.prisma.lease.findUnique({
      where: { id },
      select: LEASE_SELECT,
    });

    if (!lease) {
      throw new NotFoundException('Lease not found.');
    }

    this.assertLeaseReadAccess(lease, requester);
    return lease;
  }

  async update(
    id: string,
    dto: UpdateLeaseDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<LeaseView> {
    const existing = await this.prisma.lease.findUnique({
      where: { id },
      select: LEASE_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Lease not found.');
    }

    if (existing.status === LeaseStatus.EXPIRED || existing.status === LeaseStatus.TERMINATED) {
      throw new ConflictException(`Cannot modify a lease in final status ${existing.status}.`);
    }

    if (existing.status === LeaseStatus.ACTIVE || existing.status === LeaseStatus.EXPIRING) {
      const restrictedChanges = [
        dto.unitId !== undefined && 'unitId',
        dto.tenantId !== undefined && 'tenantId',
        dto.startDate !== undefined && 'startDate',
        dto.endDate !== undefined && 'endDate',
        dto.rentAmount !== undefined && 'rentAmount',
        dto.depositAmount !== undefined && 'depositAmount',
        dto.billingDay !== undefined && 'billingDay',
        dto.currency !== undefined && 'currency',
      ].filter(Boolean);

      if (restrictedChanges.length > 0) {
        throw new BadRequestException(
          'Cannot change rent, deposit, dates, unit, tenant, billing day, or currency on an active or expiring lease. Use renewal or termination instead.',
        );
      }

      return this.prisma.$transaction(async (tx) => {
        const updated = await tx.lease.update({
          where: { id: existing.id },
          data: { terms: dto.terms !== undefined ? dto.terms : existing.terms },
          select: LEASE_SELECT,
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.LEASE_UPDATED,
            entity: 'Lease',
            entityId: updated.id,
            before: { status: existing.status, hasTerms: existing.terms !== null },
            after: { status: updated.status, hasTerms: updated.terms !== null },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return updated;
      });
    }

    // DRAFT lease: validate any changed dates, unit, or tenant.
    const nextStartDate = dto.startDate ? parseCalendarDate(dto.startDate) : existing.startDate;
    const nextEndDate = dto.endDate ? parseCalendarDate(dto.endDate) : existing.endDate;
    this.validateLeaseTerm(nextStartDate, nextEndDate);

    if (dto.unitId && dto.unitId !== existing.unitId) {
      const unit = await this.prisma.unit.findFirst({
        where: { id: dto.unitId, deletedAt: null, property: { deletedAt: null } },
        select: { id: true, status: true },
      });
      if (!unit) {
        throw new NotFoundException('Unit not found.');
      }
      if (unit.status === UnitStatus.UNDER_MAINTENANCE) {
        throw new BadRequestException(
          'Cannot assign a lease to a unit currently UNDER_MAINTENANCE.',
        );
      }
    }

    if (dto.tenantId && dto.tenantId !== existing.tenantId) {
      const tenant = await this.prisma.tenant.findFirst({
        where: { id: dto.tenantId, deletedAt: null },
        select: { id: true },
      });
      if (!tenant) {
        throw new NotFoundException('Tenant not found.');
      }
    }

    const updateData: Prisma.LeaseUpdateInput = {};
    if (dto.unitId !== undefined) updateData.unit = { connect: { id: dto.unitId } };
    if (dto.tenantId !== undefined) updateData.tenant = { connect: { id: dto.tenantId } };
    if (dto.startDate !== undefined) updateData.startDate = nextStartDate;
    if (dto.endDate !== undefined) updateData.endDate = nextEndDate;
    if (dto.rentAmount !== undefined) updateData.rentAmount = dto.rentAmount;
    if (dto.depositAmount !== undefined) updateData.depositAmount = dto.depositAmount;
    if (dto.billingDay !== undefined) updateData.billingDay = dto.billingDay;
    if (dto.currency !== undefined) updateData.currency = dto.currency;
    if (dto.terms !== undefined) updateData.terms = dto.terms;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.lease.update({
        where: { id: existing.id },
        data: updateData,
        select: LEASE_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.LEASE_UPDATED,
          entity: 'Lease',
          entityId: updated.id,
          before: {
            unitId: existing.unitId,
            tenantId: existing.tenantId,
            startDate: formatCalendarDate(existing.startDate),
            endDate: formatCalendarDate(existing.endDate),
            rentAmount: existing.rentAmount,
            depositAmount: existing.depositAmount,
            billingDay: existing.billingDay,
          },
          after: {
            unitId: updated.unitId,
            tenantId: updated.tenantId,
            startDate: formatCalendarDate(updated.startDate),
            endDate: formatCalendarDate(updated.endDate),
            rentAmount: updated.rentAmount,
            depositAmount: updated.depositAmount,
            billingDay: updated.billingDay,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return updated;
    });
  }

  async remove(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const existing = await this.prisma.lease.findUnique({
      where: { id },
      select: LEASE_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Lease not found.');
    }

    if (existing.status !== LeaseStatus.DRAFT) {
      throw new ConflictException('Only DRAFT leases can be deleted.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.lease.delete({ where: { id: existing.id } });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.LEASE_DELETED,
          entity: 'Lease',
          entityId: existing.id,
          before: {
            unitId: existing.unitId,
            tenantId: existing.tenantId,
            startDate: formatCalendarDate(existing.startDate),
            endDate: formatCalendarDate(existing.endDate),
            rentAmount: existing.rentAmount,
            status: existing.status,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return { message: 'Draft lease deleted successfully.' };
  }

  async activate(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ): Promise<LeaseView> {
    const preview = await this.prisma.lease.findUnique({
      where: { id },
      select: { id: true, unitId: true },
    });
    if (!preview) {
      throw new NotFoundException('Lease not found.');
    }

    const today = getTodayCalendarDate(this.timezone, referenceNow);
    const maxStartDate = addDays(today, this.maxFutureActivationDays);

    let activated: LeaseView;
    let issuedInvoiceEvents: InvoiceIssuedEvent[] = [];
    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await this.lockUnitForUpdate(tx, preview.unitId);

        const lease = await tx.lease.findUnique({
          where: { id },
          include: { unit: true, tenant: true },
        });
        if (!lease) {
          throw new NotFoundException('Lease not found.');
        }

        assertLeaseTransition(lease.status, LeaseStatus.ACTIVE);

        if (lease.startDate.getTime() > maxStartDate.getTime()) {
          throw new BadRequestException(
            `Cannot activate a lease whose startDate is more than ${this.maxFutureActivationDays} days in the future.`,
          );
        }

        if (lease.unit.deletedAt !== null) {
          throw new NotFoundException('Associated unit no longer exists.');
        }

        if (lease.unit.status === UnitStatus.UNDER_MAINTENANCE) {
          throw new BadRequestException(
            'Cannot activate a lease for a unit currently UNDER_MAINTENANCE.',
          );
        }

        await this.assertNoOverlappingLease(
          tx,
          lease.unitId,
          lease.startDate,
          lease.endDate,
          lease.id,
        );

        await tx.lease.update({
          where: { id: lease.id },
          data: { status: LeaseStatus.ACTIVE },
        });

        await this.unitsService.setOccupancyStatus(tx, lease.unitId, true, requester.id, meta);

        // Deposit handling: carry over existing deposit on renewal activation, else create PENDING
        // deposit that transitions to HELD once its DEPOSIT invoice is paid.
        const carriedDeposit = lease.renewedFromLeaseId
          ? await tx.deposit.findUnique({ where: { leaseId: lease.renewedFromLeaseId } })
          : null;

        if (carriedDeposit) {
          const previousAmount = carriedDeposit.amount;
          await tx.deposit.update({
            where: { id: carriedDeposit.id },
            data: {
              leaseId: lease.id,
              carriedFromLeaseId: lease.renewedFromLeaseId,
              amount: lease.depositAmount,
              status:
                carriedDeposit.status === DepositStatus.PENDING
                  ? DepositStatus.PENDING
                  : DepositStatus.HELD,
              deductedAmount: 0,
              refundedAmount: 0,
              settledAt: null,
            },
          });

          await this.auditService.log(
            {
              userId: requester.id,
              action: AuditAction.DEPOSIT_CARRIED_OVER,
              entity: 'Deposit',
              entityId: carriedDeposit.id,
              before: {
                leaseId: lease.renewedFromLeaseId,
                amount: previousAmount,
                status: carriedDeposit.status,
              },
              after: {
                leaseId: lease.id,
                carriedFromLeaseId: lease.renewedFromLeaseId,
                amount: lease.depositAmount,
                delta: lease.depositAmount - previousAmount,
                status:
                  carriedDeposit.status === DepositStatus.PENDING
                    ? DepositStatus.PENDING
                    : DepositStatus.HELD,
              },
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
            },
            tx,
          );
        } else {
          const deposit = await tx.deposit.create({
            data: {
              leaseId: lease.id,
              amount: lease.depositAmount,
              status: lease.depositAmount === 0 ? DepositStatus.HELD : DepositStatus.PENDING,
              paidAt: lease.depositAmount === 0 ? new Date() : null,
            },
          });

          await this.auditService.log(
            {
              userId: requester.id,
              action: AuditAction.DEPOSIT_CREATED,
              entity: 'Deposit',
              entityId: deposit.id,
              after: {
                leaseId: lease.id,
                amount: deposit.amount,
                status: deposit.status,
              },
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
            },
            tx,
          );
        }

        const updated = await tx.lease.findUniqueOrThrow({
          where: { id: lease.id },
          select: LEASE_SELECT,
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.LEASE_ACTIVATED,
            entity: 'Lease',
            entityId: updated.id,
            before: { status: lease.status },
            after: {
              status: updated.status,
              unitId: updated.unitId,
              tenantId: updated.tenantId,
              startDate: formatCalendarDate(updated.startDate),
              endDate: formatCalendarDate(updated.endDate),
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        const events = await this.onLeaseActivated(tx, updated, {
          createDepositInvoice: !carriedDeposit && updated.depositAmount > 0,
          actorUserId: requester.id,
          today,
        });

        return { updated, events };
      });
      activated = outcome.updated;
      issuedInvoiceEvents = outcome.events;
    } catch (error) {
      if (isPostgresExclusionViolation(error)) {
        throw new ConflictException(
          'Lease dates overlap an existing active or expiring lease for this unit.',
        );
      }
      throw error;
    }

    for (const event of issuedInvoiceEvents) {
      this.eventEmitter.emit(BillingEvent.INVOICE_ISSUED, event);
    }

    await this.mailService.sendLeaseActivatedEmail({
      to: activated.tenant.user.email,
      tenantName: activated.tenant.name,
      propertyName: activated.unit.property.name,
      unitNumber: activated.unit.unitNumber,
      startDate: formatCalendarDate(activated.startDate),
      endDate: formatCalendarDate(activated.endDate),
      rentFormatted: formatMoneyMinorUnits(activated.rentAmount, activated.currency, this.locale),
      billingDay: activated.billingDay,
    });

    return activated;
  }

  async renew(
    id: string,
    dto: RenewLeaseDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<LeaseView> {
    const newEndDate = parseCalendarDate(dto.newEndDate);

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.lease.findUnique({
        where: { id },
        include: { unit: { select: { deletedAt: true } } },
      });

      if (!existing) {
        throw new NotFoundException('Lease not found.');
      }

      if (!OCCUPYING_LEASE_STATUSES.includes(existing.status)) {
        throw new ConflictException(
          `Only ACTIVE or EXPIRING leases can be renewed (current status: ${existing.status}).`,
        );
      }

      const pendingRenewal = await tx.lease.findFirst({
        where: {
          renewedFromLeaseId: existing.id,
          status: LeaseStatus.DRAFT,
        },
        select: { id: true },
      });

      if (pendingRenewal) {
        throw new ConflictException('A pending renewal DRAFT already exists for this lease.');
      }

      const newStartDate = addDays(existing.endDate, 1);
      this.validateLeaseTerm(newStartDate, newEndDate);

      const renewal = await tx.lease.create({
        data: {
          unitId: existing.unitId,
          tenantId: existing.tenantId,
          startDate: newStartDate,
          endDate: newEndDate,
          rentAmount: dto.newRentAmount ?? existing.rentAmount,
          depositAmount: dto.newDepositAmount ?? existing.depositAmount,
          billingDay: existing.billingDay,
          currency: existing.currency,
          status: LeaseStatus.DRAFT,
          terms: dto.terms ?? existing.terms,
          renewedFromLeaseId: existing.id,
          createdById: requester.id,
        },
        select: LEASE_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.LEASE_RENEWED,
          entity: 'Lease',
          entityId: renewal.id,
          after: {
            renewedFromLeaseId: existing.id,
            startDate: formatCalendarDate(renewal.startDate),
            endDate: formatCalendarDate(renewal.endDate),
            rentAmount: renewal.rentAmount,
            depositAmount: renewal.depositAmount,
            status: renewal.status,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return renewal;
    });
  }

  async terminate(
    id: string,
    dto: TerminateLeaseDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ): Promise<LeaseView> {
    const preview = await this.prisma.lease.findUnique({
      where: { id },
      select: { id: true, unitId: true },
    });
    if (!preview) {
      throw new NotFoundException('Lease not found.');
    }

    const terminationDate = parseCalendarDate(dto.terminationDate);
    const today = getTodayCalendarDate(this.timezone, referenceNow);
    const minTerminationDate = addDays(today, -this.maxBackdatedTerminationDays);

    if (terminationDate.getTime() < minTerminationDate.getTime()) {
      throw new BadRequestException(
        `terminationDate cannot be more than ${this.maxBackdatedTerminationDays} days in the past.`,
      );
    }

    const deductions = dto.depositDeductions ?? [];
    const totalDeductions = deductions.reduce((sum, item) => sum + item.amount, 0);

    let depositRefundAmount = 0;
    let settledEvent: {
      depositId: string;
      leaseId: string;
      deductedAmount: number;
      refundedAmount: number;
    } | null = null;

    const terminated = await this.prisma.$transaction(async (tx) => {
      await this.lockUnitForUpdate(tx, preview.unitId);

      const lease = await tx.lease.findUnique({
        where: { id },
        include: { deposit: true },
      });
      if (!lease) {
        throw new NotFoundException('Lease not found.');
      }

      assertLeaseTransition(lease.status, LeaseStatus.TERMINATED);

      if (terminationDate.getTime() < lease.startDate.getTime()) {
        throw new BadRequestException('terminationDate cannot be before lease startDate.');
      }

      if (lease.deposit) {
        // Ensure deductions/refunds never exceed what was actually paid for the deposit.
        const depositInvoice = await tx.invoice.findFirst({
          where: { leaseId: lease.id, type: InvoiceType.DEPOSIT },
          select: { paidAmount: true },
        });
        const actualPaidAmount = depositInvoice
          ? depositInvoice.paidAmount
          : lease.deposit.status === DepositStatus.PENDING
            ? 0
            : lease.deposit.amount;

        if (totalDeductions > actualPaidAmount) {
          throw new BadRequestException(
            `Total deposit deductions (${totalDeductions}) exceed the paid deposit amount (${actualPaidAmount}).`,
          );
        }

        if (actualPaidAmount === 0) {
          // Deposit was never paid; do not fabricate a refund.
          depositRefundAmount = 0;
        } else {
          const refundedAmount = actualPaidAmount - totalDeductions;
          depositRefundAmount = refundedAmount;
          const depositStatus =
            totalDeductions === 0
              ? DepositStatus.REFUNDED
              : refundedAmount === 0
                ? DepositStatus.FORFEITED
                : DepositStatus.PARTIALLY_REFUNDED;

          await tx.deposit.update({
            where: { id: lease.deposit.id },
            data: {
              deductedAmount: totalDeductions,
              refundedAmount,
              status: depositStatus,
              settledAt: new Date(),
            },
          });

          if (deductions.length > 0) {
            await tx.depositDeduction.createMany({
              data: deductions.map((item) => ({
                depositId: lease.deposit!.id,
                reason: item.reason,
                amount: item.amount,
              })),
            });
          }

          settledEvent = {
            depositId: lease.deposit.id,
            leaseId: lease.id,
            deductedAmount: totalDeductions,
            refundedAmount,
          };

          // Record-only settlement; accounting/payout entries belong to Phase 6.
          await this.auditService.log(
            {
              userId: requester.id,
              action: AuditAction.DEPOSIT_SETTLED,
              entity: 'Deposit',
              entityId: lease.deposit.id,
              before: { status: lease.deposit.status, amount: lease.deposit.amount },
              after: {
                status: depositStatus,
                actualPaidAmount,
                deductedAmount: totalDeductions,
                refundedAmount,
                deductionCount: deductions.length,
              },
              ipAddress: meta.ipAddress,
              userAgent: meta.userAgent,
            },
            tx,
          );
        }
      } else if (totalDeductions > 0) {
        throw new BadRequestException('Cannot apply deductions: this lease has no deposit record.');
      }

      await tx.lease.update({
        where: { id: lease.id },
        data: {
          status: LeaseStatus.TERMINATED,
          terminatedAt: terminationDate,
          terminationReason: dto.reason,
        },
      });

      // Cancel any pending renewal DRAFT linked to this lease.
      const pendingRenewals = await tx.lease.findMany({
        where: {
          renewedFromLeaseId: lease.id,
          status: LeaseStatus.DRAFT,
        },
        select: { id: true },
      });

      for (const renewal of pendingRenewals) {
        await tx.lease.delete({ where: { id: renewal.id } });
        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.LEASE_DELETED,
            entity: 'Lease',
            entityId: renewal.id,
            before: { status: LeaseStatus.DRAFT, renewedFromLeaseId: lease.id },
            after: { cancelledByTerminationOf: lease.id },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );
      }

      // Only vacate the unit if no other ACTIVE or EXPIRING lease remains on it.
      const otherOccupying = await tx.lease.count({
        where: {
          unitId: lease.unitId,
          id: { not: lease.id },
          status: { in: [...OCCUPYING_LEASE_STATUSES] },
        },
      });

      if (otherOccupying === 0) {
        await this.unitsService.setOccupancyStatus(tx, lease.unitId, false, requester.id, meta);
      }

      const updated = await tx.lease.findUniqueOrThrow({
        where: { id: lease.id },
        select: LEASE_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.LEASE_TERMINATED,
          entity: 'Lease',
          entityId: updated.id,
          before: { status: lease.status },
          after: {
            status: LeaseStatus.TERMINATED,
            terminatedAt: formatCalendarDate(terminationDate),
            cancelledRenewals: pendingRenewals.length,
            unitVacated: otherOccupying === 0,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return updated;
    });

    if (settledEvent) {
      this.eventEmitter.emit('lease.deposit_settled', settledEvent);
    }

    await this.mailService.sendLeaseTerminatedEmail({
      to: terminated.tenant.user.email,
      tenantName: terminated.tenant.name,
      propertyName: terminated.unit.property.name,
      unitNumber: terminated.unit.unitNumber,
      terminationDate: formatCalendarDate(terminationDate),
      reason: dto.reason,
      depositRefundFormatted: formatMoneyMinorUnits(
        depositRefundAmount,
        terminated.currency,
        this.locale,
      ),
    });

    return terminated;
  }

  /**
   * Phase 4 Billing hook: generates the DEPOSIT invoice (if non-renewal and > 0)
   * and the first RENT invoice if its billing window has arrived.
   */
  protected async onLeaseActivated(
    tx: Prisma.TransactionClient,
    lease: LeaseView,
    options: { createDepositInvoice: boolean; actorUserId: string | null; today: Date },
  ): Promise<InvoiceIssuedEvent[]> {
    return this.invoiceGenerationService.handleLeaseActivation(tx, lease, options);
  }

  protected validateLeaseTerm(startDate: Date, endDate: Date): void {
    if (endDate.getTime() <= startDate.getTime()) {
      throw new BadRequestException('endDate must be after startDate.');
    }

    // Minimum inclusive term of 1 calendar month (e.g., 2027-01-01 to 2027-01-31).
    const minEndDate = addDays(addMonths(startDate, 1), -1);
    if (endDate.getTime() < minEndDate.getTime()) {
      throw new BadRequestException('Lease term must be at least 1 calendar month.');
    }
  }

  protected async lockUnitForUpdate(tx: Prisma.TransactionClient, unitId: string): Promise<void> {
    // Row-level lock prevents concurrent activations on the same unit from racing.
    await tx.$queryRaw`SELECT id FROM "units" WHERE id = ${unitId} FOR UPDATE`;
  }

  async assertNoOverlappingLease(
    tx: Prisma.TransactionClient,
    unitId: string,
    startDate: Date,
    endDate: Date,
    excludeLeaseId?: string,
  ): Promise<void> {
    const overlapping = await tx.lease.findFirst({
      where: {
        unitId,
        id: excludeLeaseId ? { not: excludeLeaseId } : undefined,
        status: { in: [...OCCUPYING_LEASE_STATUSES] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { id: true, startDate: true, endDate: true, status: true },
    });

    if (overlapping) {
      throw new ConflictException(
        `Lease dates overlap an existing ${overlapping.status} lease (${formatCalendarDate(overlapping.startDate)} to ${formatCalendarDate(overlapping.endDate)}).`,
      );
    }
  }

  protected assertLeaseReadAccess(lease: LeaseView, requester: AuthenticatedUser): void {
    if (
      requester.role === Role.ADMIN ||
      requester.role === Role.PROPERTY_MANAGER ||
      requester.role === Role.ACCOUNTANT
    ) {
      return;
    }

    if (requester.role === Role.TENANT && lease.tenant.userId === requester.id) {
      return;
    }

    if (requester.role === Role.OWNER && lease.unit.property.owner.userId === requester.id) {
      return;
    }

    throw new ForbiddenException('You do not have permission to access this lease.');
  }
}
