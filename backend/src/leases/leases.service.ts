import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LeaseStatus, Prisma, Role, UnitStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import {
  addDays,
  addMonths,
  formatCalendarDate,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { CreateLeaseDto } from './dto/create-lease.dto';
import { ListLeasesQueryDto } from './dto/list-leases-query.dto';
import { UpdateLeaseDto } from './dto/update-lease.dto';
import { OCCUPYING_LEASE_STATUSES } from './lease-transitions';
import { LEASE_SELECT, LeaseView } from './leases.select';

@Injectable()
export class LeasesService {
  private readonly timezone: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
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
