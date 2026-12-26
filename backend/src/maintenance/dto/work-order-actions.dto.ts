import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CostBorneBy, WorkOrderStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class AssignWorkOrderDto {
  @ApiPropertyOptional({
    nullable: true,
    description: 'Active vendor UUID to assign, or null to unassign back to OPEN',
  })
  @IsOptional()
  @IsUUID()
  vendorId?: string | null;

  @ApiPropertyOptional({
    description: 'Optional scheduled date/time (ISO 8601 string)',
    example: '2027-01-10T09:00:00.000Z',
  })
  @IsOptional()
  @IsDateString()
  scheduledFor?: string | null;

  @ApiPropertyOptional({
    description: 'Estimated cost in integer minor units / cents',
    minimum: 0,
    example: 25000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  estimatedCost?: number;
}

export class CreateVendorQuoteDto {
  @ApiPropertyOptional({
    description:
      'Vendor UUID (required for staff entering on behalf of a vendor; derived from authenticated VENDOR otherwise)',
  })
  @IsOptional()
  @IsUUID()
  vendorId?: string;

  @ApiProperty({ description: 'Quote amount in integer cents', minimum: 0, example: 35000 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  amount!: number;

  @ApiProperty({ example: 'Replace P-trap assembly and test under pressure.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  description!: string;

  @ApiProperty({ description: 'Quote validity date (YYYY-MM-DD)', example: '2027-01-31' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'validUntil must be in YYYY-MM-DD format.' })
  validUntil!: string;
}

export class UpdateWorkOrderStatusDto {
  @ApiProperty({
    enum: [
      WorkOrderStatus.OPEN,
      WorkOrderStatus.IN_PROGRESS,
      WorkOrderStatus.CLOSED,
      WorkOrderStatus.CANCELLED,
    ],
  })
  @IsEnum(WorkOrderStatus)
  status!: WorkOrderStatus;

  @ApiPropertyOptional({ description: 'Required when cancelling or reopening' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ description: 'Optional note recorded on the timeline' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({
    enum: CostBorneBy,
    description:
      'Required when closing a vendor-completed work order that has actualCost > 0 and no Expense recorded yet',
  })
  @IsOptional()
  @IsEnum(CostBorneBy)
  costBorneBy?: CostBorneBy;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  costBorneReason?: string;
}

export class AddWorkOrderCommentDto {
  @ApiProperty({ example: 'Technician is on site checking the shutoff valve.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body!: string;

  @ApiPropertyOptional({
    description: 'Internal notes are visible only to staff (ADMIN, PROPERTY_MANAGER, ACCOUNTANT)',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  isInternal?: boolean;
}

export class CompleteWorkOrderDto {
  @ApiProperty({ description: 'Actual cost in integer cents (>= 0)', minimum: 0, example: 24500 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  actualCost!: number;

  @ApiPropertyOptional({
    enum: CostBorneBy,
    description:
      'Required for ADMIN/PROPERTY_MANAGER when actualCost > 0; omitted by VENDOR (confirmed by manager on CLOSE)',
  })
  @IsOptional()
  @IsEnum(CostBorneBy)
  costBorneBy?: CostBorneBy;

  @ApiPropertyOptional({ example: 'Normal wear and tear on plumbing fixture.' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  costBorneReason?: string;

  @ApiPropertyOptional({ example: 'Replaced P-trap and tested for leaks.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  completionNotes?: string;

  @ApiPropertyOptional({ description: 'Optional completion timestamp (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  completedAt?: string;
}

export class AdjustWorkOrderCostDto {
  @ApiProperty({ description: 'Corrected cost in integer cents (>= 0)', minimum: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  actualCost!: number;

  @ApiProperty({ enum: CostBorneBy })
  @IsEnum(CostBorneBy)
  costBorneBy!: CostBorneBy;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  costBorneReason?: string;

  @ApiProperty({ description: 'Mandatory audit reason for the cost correction' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class RateWorkOrderDto {
  @ApiProperty({ minimum: 1, maximum: 5, example: 5 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({ example: 'Prompt and clean repair.' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}

export class RunMaintenanceJobDto {
  @ApiPropertyOptional({
    description: 'Optional ISO 8601 timestamp or YYYY-MM-DD override for testing/demos',
  })
  @IsOptional()
  @IsString()
  now?: string;
}
