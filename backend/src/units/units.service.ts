import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { LeaseStatus, Prisma, Role, UnitStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { BulkCreateUnitsDto } from './dto/bulk-create-units.dto';
import { CreateUnitDto } from './dto/create-unit.dto';
import { ListUnitsQueryDto } from './dto/list-units-query.dto';
import { UpdateUnitDto } from './dto/update-unit.dto';

const UNIT_SELECT = {
  id: true,
  propertyId: true,
  unitNumber: true,
  floor: true,
  bedrooms: true,
  bathrooms: true,
  sizeSqm: true,
  baseRent: true,
  amenities: true,
  status: true,
  createdAt: true,
  updatedAt: true,
  property: {
    select: {
      id: true,
      name: true,
      ownerId: true,
      owner: {
        select: {
          userId: true,
        },
      },
    },
  },
} satisfies Prisma.UnitSelect;

export type UnitView = Prisma.UnitGetPayload<{ select: typeof UNIT_SELECT }>;

const CURRENT_LEASE_SELECT = {
  id: true,
  tenantId: true,
  startDate: true,
  endDate: true,
  rentAmount: true,
  currency: true,
  status: true,
  tenant: {
    select: {
      id: true,
      name: true,
    },
  },
} satisfies Prisma.LeaseSelect;

export type UnitCurrentLeaseSummary = Prisma.LeaseGetPayload<{
  select: typeof CURRENT_LEASE_SELECT;
}>;

export interface UnitDetailView extends UnitView {
  currentLease: UnitCurrentLeaseSummary | null;
}

@Injectable()
export class UnitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    propertyId: string,
    dto: CreateUnitDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<UnitView> {
    await this.requireActiveProperty(propertyId);

    const status = dto.status ?? UnitStatus.VACANT;
    if (status === UnitStatus.OCCUPIED) {
      throw new BadRequestException(
        'Cannot manually create a unit with status OCCUPIED. Occupancy is managed by the Leases module.',
      );
    }

    const duplicate = await this.prisma.unit.findFirst({
      where: { propertyId, unitNumber: dto.unitNumber, deletedAt: null },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException(
        `Unit number "${dto.unitNumber}" already exists in this property.`,
      );
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const unit = await tx.unit.create({
          data: {
            propertyId,
            unitNumber: dto.unitNumber,
            floor: dto.floor ?? null,
            bedrooms: dto.bedrooms,
            bathrooms: dto.bathrooms,
            sizeSqm: dto.sizeSqm ?? null,
            baseRent: dto.baseRent,
            amenities: dto.amenities ?? [],
            status,
          },
          select: UNIT_SELECT,
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.UNIT_CREATED,
            entity: 'Unit',
            entityId: unit.id,
            after: {
              propertyId: unit.propertyId,
              unitNumber: unit.unitNumber,
              status: unit.status,
              baseRent: unit.baseRent,
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return unit;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          `Unit number "${dto.unitNumber}" already exists in this property.`,
        );
      }
      throw error;
    }
  }

  async bulkCreate(
    propertyId: string,
    dto: BulkCreateUnitsDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ createdCount: number; units: UnitView[] }> {
    await this.requireActiveProperty(propertyId);

    const seenNumbers = new Set<string>();
    const payloadDuplicates = new Set<string>();
    for (const unit of dto.units) {
      if (unit.status === UnitStatus.OCCUPIED) {
        throw new BadRequestException(
          `Unit "${unit.unitNumber}": cannot manually set status to OCCUPIED.`,
        );
      }
      if (seenNumbers.has(unit.unitNumber)) {
        payloadDuplicates.add(unit.unitNumber);
      }
      seenNumbers.add(unit.unitNumber);
    }

    if (payloadDuplicates.size > 0) {
      throw new ConflictException(
        `Duplicate unit numbers in request payload: ${Array.from(payloadDuplicates).join(', ')}.`,
      );
    }

    const existingConflicts = await this.prisma.unit.findMany({
      where: {
        propertyId,
        deletedAt: null,
        unitNumber: { in: Array.from(seenNumbers) },
      },
      select: { unitNumber: true },
    });

    if (existingConflicts.length > 0) {
      const conflictingNumbers = existingConflicts.map((u) => u.unitNumber);
      throw new ConflictException(
        `Unit numbers already exist in this property: ${conflictingNumbers.join(', ')}.`,
      );
    }

    try {
      const units = await this.prisma.$transaction(async (tx) => {
        const created: UnitView[] = [];
        for (const item of dto.units) {
          const unit = await tx.unit.create({
            data: {
              propertyId,
              unitNumber: item.unitNumber,
              floor: item.floor ?? null,
              bedrooms: item.bedrooms,
              bathrooms: item.bathrooms,
              sizeSqm: item.sizeSqm ?? null,
              baseRent: item.baseRent,
              amenities: item.amenities ?? [],
              status: item.status ?? UnitStatus.VACANT,
            },
            select: UNIT_SELECT,
          });
          created.push(unit);
        }

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.UNITS_BULK_CREATED,
            entity: 'Property',
            entityId: propertyId,
            after: {
              createdCount: created.length,
              unitNumbers: created.map((u) => u.unitNumber),
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return created;
      });

      return { createdCount: units.length, units };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('One or more unit numbers already exist in this property.');
      }
      throw error;
    }
  }

  async findAllByProperty(
    propertyId: string,
    query: ListUnitsQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<UnitView>> {
    const property = await this.requireActiveProperty(propertyId);

    if (requester.role === Role.OWNER && property.owner.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to view units of this property.');
    }

    if (
      query.minRent !== undefined &&
      query.maxRent !== undefined &&
      query.minRent > query.maxRent
    ) {
      throw new BadRequestException('minRent cannot be greater than maxRent.');
    }

    const where: Prisma.UnitWhereInput = {
      propertyId,
      deletedAt: null,
    };

    if (query.status) {
      where.status = query.status;
    }

    if (query.bedrooms !== undefined) {
      where.bedrooms = query.bedrooms;
    }

    if (query.minRent !== undefined || query.maxRent !== undefined) {
      where.baseRent = {};
      if (query.minRent !== undefined) where.baseRent.gte = query.minRent;
      if (query.maxRent !== undefined) where.baseRent.lte = query.maxRent;
    }

    const skip = (query.page - 1) * query.limit;

    const [data, total] = await Promise.all([
      this.prisma.unit.findMany({
        where,
        select: UNIT_SELECT,
        orderBy: [{ floor: 'asc' }, { unitNumber: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.unit.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async findOne(id: string, requester: AuthenticatedUser): Promise<UnitDetailView> {
    const unit = await this.prisma.unit.findFirst({
      where: { id, deletedAt: null, property: { deletedAt: null } },
      select: UNIT_SELECT,
    });

    if (!unit) {
      throw new NotFoundException('Unit not found.');
    }

    if (requester.role === Role.OWNER && unit.property.owner.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to access this unit.');
    }

    const currentLease = await this.prisma.lease.findFirst({
      where: {
        unitId: unit.id,
        status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] },
      },
      select: CURRENT_LEASE_SELECT,
      orderBy: { startDate: 'desc' },
    });

    return {
      ...unit,
      currentLease,
    };
  }

  async update(
    id: string,
    dto: UpdateUnitDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<UnitView> {
    const existing = await this.prisma.unit.findFirst({
      where: { id, deletedAt: null, property: { deletedAt: null } },
      select: UNIT_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Unit not found.');
    }

    if (dto.status !== undefined && dto.status !== existing.status) {
      // TODO(Phase 3 - Leases): Only the Leases module may transition units to or from OCCUPIED
      // via setOccupancyStatus(). Manual edits are restricted to VACANT <-> UNDER_MAINTENANCE.
      if (existing.status === UnitStatus.OCCUPIED || dto.status === UnitStatus.OCCUPIED) {
        throw new BadRequestException(
          'Cannot manually transition a unit to or from OCCUPIED. Occupancy is managed by the Leases module.',
        );
      }
    }

    if (dto.unitNumber !== undefined && dto.unitNumber !== existing.unitNumber) {
      const duplicate = await this.prisma.unit.findFirst({
        where: {
          propertyId: existing.propertyId,
          unitNumber: dto.unitNumber,
          deletedAt: null,
          id: { not: existing.id },
        },
        select: { id: true },
      });
      if (duplicate) {
        throw new ConflictException(
          `Unit number "${dto.unitNumber}" already exists in this property.`,
        );
      }
    }

    const updateData: Prisma.UnitUpdateInput = {};
    if (dto.unitNumber !== undefined) updateData.unitNumber = dto.unitNumber;
    if (dto.floor !== undefined) updateData.floor = dto.floor;
    if (dto.bedrooms !== undefined) updateData.bedrooms = dto.bedrooms;
    if (dto.bathrooms !== undefined) updateData.bathrooms = dto.bathrooms;
    if (dto.sizeSqm !== undefined) updateData.sizeSqm = dto.sizeSqm;
    if (dto.baseRent !== undefined) updateData.baseRent = dto.baseRent;
    if (dto.amenities !== undefined) updateData.amenities = dto.amenities;
    if (dto.status !== undefined) updateData.status = dto.status;

    const statusChanged = dto.status !== undefined && dto.status !== existing.status;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const updated = await tx.unit.update({
          where: { id: existing.id },
          data: updateData,
          select: UNIT_SELECT,
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: statusChanged ? AuditAction.UNIT_STATUS_CHANGED : AuditAction.UNIT_UPDATED,
            entity: 'Unit',
            entityId: updated.id,
            before: {
              unitNumber: existing.unitNumber,
              status: existing.status,
              baseRent: existing.baseRent,
            },
            after: {
              unitNumber: updated.unitNumber,
              status: updated.status,
              baseRent: updated.baseRent,
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return updated;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException(
          `Unit number "${dto.unitNumber}" already exists in this property.`,
        );
      }
      throw error;
    }
  }

  async softDelete(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const existing = await this.prisma.unit.findFirst({
      where: { id, deletedAt: null, property: { deletedAt: null } },
      select: UNIT_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Unit not found.');
    }

    if (existing.status === UnitStatus.OCCUPIED) {
      throw new ConflictException('Cannot delete an OCCUPIED unit.');
    }

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.unit.update({
        where: { id: existing.id },
        data: { deletedAt: now },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.UNIT_DELETED,
          entity: 'Unit',
          entityId: existing.id,
          before: { unitNumber: existing.unitNumber, status: existing.status, deletedAt: null },
          after: {
            unitNumber: existing.unitNumber,
            status: existing.status,
            deletedAt: now.toISOString(),
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return { message: 'Unit deleted successfully.' };
  }

  /**
   * Internal service method reserved for the Phase 3 Leases module.
   * Must be invoked inside the lease activation / termination database transaction.
   *
   * TODO(Phase 3 - Leases): Call this method when activating, expiring, or terminating a lease.
   */
  async setOccupancyStatus(
    tx: Prisma.TransactionClient,
    unitId: string,
    occupied: boolean,
    actorUserId: string | null,
    meta: RequestMeta = {},
  ): Promise<void> {
    const unit = await tx.unit.findFirst({
      where: { id: unitId, deletedAt: null },
      select: { id: true, status: true },
    });

    if (!unit) {
      throw new NotFoundException('Unit not found.');
    }

    const nextStatus = occupied ? UnitStatus.OCCUPIED : UnitStatus.VACANT;
    if (unit.status === nextStatus) {
      return;
    }

    await tx.unit.update({
      where: { id: unit.id },
      data: { status: nextStatus },
    });

    await this.auditService.log(
      {
        userId: actorUserId,
        action: AuditAction.UNIT_STATUS_CHANGED,
        entity: 'Unit',
        entityId: unit.id,
        before: { status: unit.status },
        after: { status: nextStatus, source: 'lease_lifecycle' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
      tx,
    );
  }

  /**
   * Internal service method reserved for the Phase 5 Maintenance module.
   * Transitions VACANT <-> UNDER_MAINTENANCE strictly inside the caller's transaction.
   * Never alters an OCCUPIED unit.
   */
  async setMaintenanceStatus(
    tx: Prisma.TransactionClient,
    unitId: string,
    underMaintenance: boolean,
    actorUserId: string | null,
    meta: RequestMeta = {},
  ): Promise<boolean> {
    const unit = await tx.unit.findFirst({
      where: { id: unitId, deletedAt: null },
      select: { id: true, status: true },
    });

    if (!unit) {
      throw new NotFoundException('Unit not found.');
    }

    if (unit.status === UnitStatus.OCCUPIED) {
      // Occupied units remain OCCUPIED even during maintenance.
      return false;
    }

    const nextStatus = underMaintenance ? UnitStatus.UNDER_MAINTENANCE : UnitStatus.VACANT;
    if (unit.status === nextStatus) {
      return false;
    }

    await tx.unit.update({
      where: { id: unit.id },
      data: { status: nextStatus },
    });

    await this.auditService.log(
      {
        userId: actorUserId,
        action: AuditAction.UNIT_STATUS_CHANGED,
        entity: 'Unit',
        entityId: unit.id,
        before: { status: unit.status },
        after: { status: nextStatus, source: 'maintenance_downtime' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
      tx,
    );

    return true;
  }

  private async requireActiveProperty(propertyId: string) {
    const property = await this.prisma.property.findFirst({
      where: { id: propertyId, deletedAt: null },
      include: { owner: { select: { userId: true } } },
    });

    if (!property) {
      throw new NotFoundException('Property not found.');
    }

    return property;
  }
}
