import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, Min } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export const TREND_METRICS = [
  'revenue',
  'billed',
  'collection_rate',
  'occupancy',
  'maintenance_cost',
  'expenses',
  'leases',
] as const;
export type TrendMetric = (typeof TREND_METRICS)[number];

export class DashboardSummaryQueryDto {
  @ApiPropertyOptional({ description: 'As-of date YYYY-MM-DD (defaults to today in APP_TIMEZONE)' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'asOf must be YYYY-MM-DD.' })
  asOf?: string;

  @ApiPropertyOptional({ description: 'Optional property filter (ownership-checked for OWNER)' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;
}

export class DashboardTrendsQueryDto {
  @ApiProperty({ enum: TREND_METRICS, example: 'revenue' })
  @IsIn(TREND_METRICS)
  metric!: TrendMetric;

  @ApiProperty({ description: 'Start month YYYY-MM', example: '2026-01' })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'from must be YYYY-MM.' })
  from!: string;

  @ApiProperty({ description: 'End month YYYY-MM (max 36 months range)', example: '2026-12' })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'to must be YYYY-MM.' })
  to!: string;

  @ApiPropertyOptional({ enum: ['month'], default: 'month' })
  @IsOptional()
  @IsIn(['month'])
  interval = 'month' as const;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  propertyId?: string;
}

export class DashboardPropertiesQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'As-of date YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOf?: string;

  @ApiPropertyOptional({
    enum: ['name', 'occupancyRate', 'rentCollected', 'arrears', 'maintenanceCost', 'noi'],
    default: 'name',
  })
  @IsOptional()
  @IsIn(['name', 'occupancyRate', 'rentCollected', 'arrears', 'maintenanceCost', 'noi'])
  sortBy: 'name' | 'occupancyRate' | 'rentCollected' | 'arrears' | 'maintenanceCost' | 'noi' =
    'name';

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'asc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder: 'asc' | 'desc' = 'asc';
}

export class UpdateDashboardSettingsDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 365, example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  overdueDaysThreshold?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 365, example: 30 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  vacancyDaysThreshold?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 36, example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(36)
  defaultTrendMonths?: number;

  @ApiPropertyOptional({ minimum: 100, maximum: 100000, example: 10000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(100)
  @Max(100000)
  exportRowCap?: number;
}

export class AnalyticsReportQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'As-of date YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  asOf?: string;

  @ApiPropertyOptional({ description: 'From date YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  @ApiPropertyOptional({ description: 'To date YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @ApiPropertyOptional({ description: 'Optional property filter' })
  @IsOptional()
  @IsUUID()
  propertyId?: string;

  @ApiPropertyOptional({ description: 'Optional owner filter' })
  @IsOptional()
  @IsUUID()
  ownerId?: string;

  @ApiPropertyOptional({ description: 'Days window for lease-expiry report', default: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  within?: number;

  @ApiPropertyOptional({ enum: ['json', 'csv', 'pdf'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'csv', 'pdf'])
  format: 'json' | 'csv' | 'pdf' = 'json';
}
