import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Prisma, Role } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { buildPaginatedResponse, Roles } from '../common';
import { PaginationQueryDto } from '../common/dto/pagination.dto';
import { parseCalendarDate } from '../common/utils/date.util';
import { PrismaService } from '../prisma/prisma.service';

const REDACTED_KEYS = new Set([
  'password',
  'passwordhash',
  'token',
  'tokenhash',
  'secret',
  'refreshtoken',
  'authorization',
]);

function redactJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactJson);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (REDACTED_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactJson(v);
      }
    }
    return out;
  }
  return value;
}

class ListAuditLogsQueryDto extends PaginationQueryDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsString()
  action?: string;

  @IsOptional()
  @IsString()
  entity?: string;

  @IsOptional()
  @Type(() => String)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @IsOptional()
  @Type(() => String)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

@ApiTags('Audit Logs')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiOperation({ summary: 'Paginated audit log viewer (ADMIN only; secrets redacted)' })
  async findAll(@Query() query: ListAuditLogsQueryDto) {
    const where: Prisma.AuditLogWhereInput = {};
    if (query.userId) where.userId = query.userId;
    if (query.action) where.action = query.action;
    if (query.entity) where.entity = query.entity;
    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) where.createdAt.gte = parseCalendarDate(query.from);
      if (query.to) {
        where.createdAt.lte = new Date(parseCalendarDate(query.to).getTime() + 86_399_999);
      }
    }

    const skip = (query.page - 1) * query.limit;
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: {
          user: { select: { id: true, email: true, role: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);

    const sanitized = rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      user: r.user,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      before: redactJson(r.before),
      after: redactJson(r.after),
      ipAddress: r.ipAddress,
      userAgent: r.userAgent,
      createdAt: r.createdAt,
    }));

    return buildPaginatedResponse(sanitized, total, query.page, query.limit);
  }
}
