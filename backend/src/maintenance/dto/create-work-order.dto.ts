import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceCategory, WorkOrderPriority } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export class CreateWorkOrderDto {
  @ApiPropertyOptional({
    description:
      'Target unit UUID (required for ADMIN/PROPERTY_MANAGER; derived from active lease for TENANT and must NOT be provided by tenants)',
  })
  @IsOptional()
  @IsUUID()
  unitId?: string;

  @ApiPropertyOptional({
    description:
      'Optional tenant UUID (for staff creating on behalf of a tenant; derived from JWT for TENANT and must NOT be provided by tenants)',
  })
  @IsOptional()
  @IsUUID()
  tenantId?: string;

  @ApiProperty({ example: 'Kitchen sink leak under cabinet' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: 'Water is dripping steadily from the P-trap when the faucet runs.' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  description!: string;

  @ApiProperty({ enum: MaintenanceCategory, example: MaintenanceCategory.PLUMBING })
  @IsEnum(MaintenanceCategory)
  category!: MaintenanceCategory;

  @ApiProperty({ enum: WorkOrderPriority, example: WorkOrderPriority.MEDIUM })
  @IsEnum(WorkOrderPriority)
  priority!: WorkOrderPriority;

  @ApiPropertyOptional({
    description: 'Required true when a TENANT submits an EMERGENCY priority request',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  emergencyConfirmed?: boolean;

  @ApiPropertyOptional({
    description: 'If true, VACANT units move to UNDER_MAINTENANCE while IN_PROGRESS',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  requiresUnitDowntime?: boolean;
}
