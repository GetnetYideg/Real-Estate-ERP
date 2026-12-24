import { ApiPropertyOptional } from '@nestjs/swagger';
import { LeaseStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Min } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const LEASE_SORT_FIELDS = [
  'startDate',
  'endDate',
  'rentAmount',
  'status',
  'createdAt',
] as const;
export type LeaseSortField = (typeof LEASE_SORT_FIELDS)[number];

export class ListLeasesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: LeaseStatus })
  @IsOptional()
  @IsEnum(LeaseStatus)
  status?: LeaseStatus;

  @ApiPropertyOptional({ description: 'Filter by unit ID (UUID)' })
  @IsOptional()
  @IsUUID()
  unitId?: string;

  @ApiPropertyOptional({ description: 'Filter by tenant profile ID (UUID)' })
  @IsOptional()
  @IsUUID()
  tenantId?: string;

  @ApiPropertyOptional({ description: 'Filter by property ID (UUID)' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({
    description: 'Return ACTIVE/EXPIRING leases ending within the next N days',
    minimum: 1,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  expiringWithinDays?: number;

  @ApiPropertyOptional({ description: 'Filter leases ending on or after this date (YYYY-MM-DD)' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fromDate?: string;

  @ApiPropertyOptional({
    description: 'Filter leases starting on or before this date (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  toDate?: string;

  @ApiPropertyOptional({ enum: LEASE_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(LEASE_SORT_FIELDS)
  sortBy: LeaseSortField = 'createdAt';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'desc';
}
