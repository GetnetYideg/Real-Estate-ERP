import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Role } from '@prisma/client';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Roles } from '../common';
import { PrismaService } from '../prisma/prisma.service';

class GlobalSearchQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

@ApiTags('Search')
@ApiBearerAuth()
@Controller('search')
export class SearchController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT)
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @ApiOperation({
    summary:
      'Global staff search across properties, units, tenants, owners, leases, invoices, and work orders (max 5 per type)',
  })
  async search(@Query() query: GlobalSearchQueryDto) {
    const q = query.q?.trim() ?? '';
    if (q.length < 2) {
      return {
        query: q,
        results: {
          properties: [],
          units: [],
          tenants: [],
          owners: [],
          leases: [],
          invoices: [],
          workOrders: [],
        },
      };
    }

    const [properties, units, tenants, owners, leases, invoices, workOrders] = await Promise.all([
      this.prisma.property.findMany({
        where: {
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { addressLine: { contains: q, mode: 'insensitive' } },
            { city: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true, name: true, city: true },
        take: 5,
      }),
      this.prisma.unit.findMany({
        where: {
          deletedAt: null,
          unitNumber: { contains: q, mode: 'insensitive' },
        },
        select: {
          id: true,
          unitNumber: true,
          propertyId: true,
          property: { select: { name: true } },
        },
        take: 5,
      }),
      this.prisma.tenant.findMany({
        where: {
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
            { user: { email: { contains: q, mode: 'insensitive' } } },
          ],
        },
        select: { id: true, name: true, user: { select: { email: true } } },
        take: 5,
      }),
      this.prisma.owner.findMany({
        where: {
          deletedAt: null,
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q, mode: 'insensitive' } },
            { user: { email: { contains: q, mode: 'insensitive' } } },
          ],
        },
        select: { id: true, name: true, user: { select: { email: true } } },
        take: 5,
      }),
      this.prisma.lease.findMany({
        where: {
          OR: [
            { tenant: { name: { contains: q, mode: 'insensitive' } } },
            { unit: { unitNumber: { contains: q, mode: 'insensitive' } } },
          ],
        },
        select: {
          id: true,
          status: true,
          tenant: { select: { name: true } },
          unit: { select: { unitNumber: true, property: { select: { name: true } } } },
        },
        take: 5,
      }),
      this.prisma.invoice.findMany({
        where: {
          invoiceNumber: { contains: q, mode: 'insensitive' },
        },
        select: { id: true, invoiceNumber: true, status: true, balance: true },
        take: 5,
      }),
      this.prisma.workOrder.findMany({
        where: {
          OR: [
            { workOrderNumber: { contains: q, mode: 'insensitive' } },
            { title: { contains: q, mode: 'insensitive' } },
          ],
        },
        select: { id: true, workOrderNumber: true, title: true, status: true, priority: true },
        take: 5,
      }),
    ]);

    return {
      query: q,
      results: {
        properties,
        units,
        tenants,
        owners,
        leases,
        invoices,
        workOrders,
      },
    };
  }
}
