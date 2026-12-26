import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MaintenanceCategory } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateVendorDto {
  @ApiProperty({ example: 'FlowRight Plumbing' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ example: 'FlowRight Plumbing LLC' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  companyName?: string;

  @ApiPropertyOptional({ example: 'Sam Rivera' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  contactName?: string;

  @ApiPropertyOptional({ example: '+15550400001' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @ApiPropertyOptional({
    description: 'Required when inviteToPortal=true; optional for phone-only vendors',
    example: 'dispatch@flowright.local',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  email?: string;

  @ApiProperty({ enum: MaintenanceCategory, example: MaintenanceCategory.PLUMBING })
  @IsEnum(MaintenanceCategory)
  category!: MaintenanceCategory;

  @ApiPropertyOptional({ type: [String], example: ['Downtown', 'Eastside'] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  serviceAreas?: string[];

  @ApiPropertyOptional({
    description: 'Hourly rate in integer minor units / cents',
    example: 11000,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  hourlyRate?: number;

  @ApiPropertyOptional({ example: '24/7 emergency response available.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @ApiPropertyOptional({
    description: 'If true, atomically creates a PENDING VENDOR user and sends an invitation link.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  inviteToPortal?: boolean;
}
