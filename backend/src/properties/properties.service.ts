import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ManagementFeeType, Prisma, Role, UnitStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePropertyDto } from './dto/create-property.dto';
import { ListPropertiesQueryDto } from './dto/list-properties-query.dto';
import { UpdatePropertyDto } from './dto/update-property.dto';

const PROPERTY_SELECT = {
  id: true,
  ownerId: true,
  name: true,
  addressLine: true,
  city: true,
  region: true,
  country: true,
  type: true,
  description: true,
  managementFeeType: true,
  managementFeeValue: true,
  latitude: true,
  longitude: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  owner: {
    select: {
      id: true,
      userId: true,
      name: true,
      isActive: true,
    },
  },
} satisfies Prisma.PropertySelect;

export type PropertyView = Prisma.PropertyGetPayload<{ select: typeof PROPERTY_SELECT }>;

export interface PropertyUnitCounts {
  total: number;
  VACANT: number;
  OCCUPIED: number;
  UNDER_MAINTENANCE: number;
}

export interface PropertyDetailView extends PropertyView {
  unitCounts: PropertyUnitCounts;
  occupancyRate: number;
}

@Injectable()
export class PropertiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async create(
    dto: CreatePropertyDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<PropertyView> {
    this.validateManagementFee(dto.managementFeeType, dto.managementFeeValue);

    const owner = await this.prisma.owner.findFirst({
      where: { id: dto.ownerId, deletedAt: null },
    });
    if (!owner) {
      throw new NotFoundException('Owner not found.');
    }
    if (!owner.isActive) {
      throw new ConflictException('Cannot assign a property to an inactive owner.');
    }

    return this.prisma.$transaction(async (tx) => {
      const property = await tx.property.create({
        data: {
          ownerId: dto.ownerId,
          name: dto.name,
          addressLine: dto.addressLine,
          city: dto.city,
          region: dto.region,
          country: dto.country,
          type: dto.type,
          description: dto.description ?? null,
          managementFeeType: dto.managementFeeType,
          managementFeeValue: dto.managementFeeValue,
          latitude: dto.latitude ?? null,
          longitude: dto.longitude ?? null,
          isActive: dto.isActive ?? true,
        },
        select: PROPERTY_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.PROPERTY_CREATED,
          entity: 'Property',
          entityId: property.id,
          after: {
            ownerId: property.ownerId,
            city: property.city,
            type: property.type,
            managementFeeType: property.managementFeeType,
            managementFeeValue: property.managementFeeValue,
            isActive: property.isActive,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return property;
    });
  }

  async findAll(
    query: ListPropertiesQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<PropertyView>> {
    const where: Prisma.PropertyWhereInput = {
      deletedAt: null,
    };

    if (requester.role === Role.OWNER) {
      // Derive ownership from the authenticated user; never trust ownerId from query params.
      where.owner = { userId: requester.id, deletedAt: null };
    } else if (query.ownerId) {
      where.ownerId = query.ownerId;
    }

    if (query.city) {
      where.city = { contains: query.city, mode: 'insensitive' };
    }

    if (query.type) {
      where.type = query.type;
    }

    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { addressLine: { contains: query.search, mode: 'insensitive' } },
        { city: { contains: query.search, mode: 'insensitive' } },
        { region: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: Prisma.PropertyOrderByWithRelationInput = {
      [query.sortBy]: query.sortOrder,
    };

    const [data, total] = await Promise.all([
      this.prisma.property.findMany({
        where,
        select: PROPERTY_SELECT,
        orderBy,
        skip,
        take: query.limit,
      }),
      this.prisma.property.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async findOne(id: string, requester: AuthenticatedUser): Promise<PropertyDetailView> {
    const property = await this.prisma.property.findFirst({
      where: { id, deletedAt: null },
      select: PROPERTY_SELECT,
    });

    if (!property) {
      throw new NotFoundException('Property not found.');
    }

    if (requester.role === Role.OWNER && property.owner.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to access this property.');
    }

    const grouped = await this.prisma.unit.groupBy({
      by: ['status'],
      where: {
        propertyId: property.id,
        deletedAt: null,
      },
      _count: { _all: true },
    });

    const unitCounts: PropertyUnitCounts = {
      total: 0,
      VACANT: 0,
      OCCUPIED: 0,
      UNDER_MAINTENANCE: 0,
    };

    for (const row of grouped) {
      unitCounts[row.status] = row._count._all;
      unitCounts.total += row._count._all;
    }

    const occupancyRate =
      unitCounts.total === 0
        ? 0
        : Math.round((unitCounts.OCCUPIED / unitCounts.total) * 10000) / 100;

    return {
      ...property,
      unitCounts,
      occupancyRate,
    };
  }

  async update(
    id: string,
    dto: UpdatePropertyDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<PropertyView> {
    const existing = await this.prisma.property.findFirst({
      where: { id, deletedAt: null },
      select: PROPERTY_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Property not found.');
    }

    const effectiveFeeType = dto.managementFeeType ?? existing.managementFeeType;
    const effectiveFeeValue = dto.managementFeeValue ?? existing.managementFeeValue;
    this.validateManagementFee(effectiveFeeType, effectiveFeeValue);

    if (dto.ownerId && dto.ownerId !== existing.ownerId) {
      const owner = await this.prisma.owner.findFirst({
        where: { id: dto.ownerId, deletedAt: null },
      });
      if (!owner) {
        throw new NotFoundException('Target owner not found.');
      }
      if (!owner.isActive) {
        throw new ConflictException('Cannot assign a property to an inactive owner.');
      }
    }

    const updateData: Prisma.PropertyUpdateInput = {};
    if (dto.ownerId !== undefined) updateData.owner = { connect: { id: dto.ownerId } };
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.addressLine !== undefined) updateData.addressLine = dto.addressLine;
    if (dto.city !== undefined) updateData.city = dto.city;
    if (dto.region !== undefined) updateData.region = dto.region;
    if (dto.country !== undefined) updateData.country = dto.country;
    if (dto.type !== undefined) updateData.type = dto.type;
    if (dto.description !== undefined) updateData.description = dto.description;
    if (dto.managementFeeType !== undefined) updateData.managementFeeType = dto.managementFeeType;
    if (dto.managementFeeValue !== undefined)
      updateData.managementFeeValue = dto.managementFeeValue;
    if (dto.latitude !== undefined) updateData.latitude = dto.latitude;
    if (dto.longitude !== undefined) updateData.longitude = dto.longitude;
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;

    const statusChanged = dto.isActive !== undefined && dto.isActive !== existing.isActive;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.property.update({
        where: { id: existing.id },
        data: updateData,
        select: PROPERTY_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: statusChanged
            ? AuditAction.PROPERTY_STATUS_CHANGED
            : AuditAction.PROPERTY_UPDATED,
          entity: 'Property',
          entityId: updated.id,
          before: {
            ownerId: existing.ownerId,
            city: existing.city,
            type: existing.type,
            managementFeeType: existing.managementFeeType,
            managementFeeValue: existing.managementFeeValue,
            isActive: existing.isActive,
          },
          after: {
            ownerId: updated.ownerId,
            city: updated.city,
            type: updated.type,
            managementFeeType: updated.managementFeeType,
            managementFeeValue: updated.managementFeeValue,
            isActive: updated.isActive,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return updated;
    });
  }

  async softDelete(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const existing = await this.prisma.property.findFirst({
      where: { id, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException('Property not found.');
    }

    const occupiedCount = await this.prisma.unit.count({
      where: {
        propertyId: existing.id,
        status: UnitStatus.OCCUPIED,
        deletedAt: null,
      },
    });

    if (occupiedCount > 0) {
      throw new ConflictException('Cannot delete a property that has units with status OCCUPIED.');
    }

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.property.update({
        where: { id: existing.id },
        data: { deletedAt: now, isActive: false },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.PROPERTY_DELETED,
          entity: 'Property',
          entityId: existing.id,
          before: { isActive: existing.isActive, deletedAt: null },
          after: { isActive: false, deletedAt: now.toISOString() },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return { message: 'Property deleted successfully.' };
  }

  private validateManagementFee(type: ManagementFeeType, value: number): void {
    if (type === ManagementFeeType.PERCENTAGE && value > 10000) {
      throw new BadRequestException(
        'PERCENTAGE managementFeeValue is in basis points and must be between 0 and 10000 (100.00%).',
      );
    }
  }
}
