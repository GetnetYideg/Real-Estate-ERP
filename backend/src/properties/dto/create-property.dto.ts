import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ManagementFeeType, PropertyType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreatePropertyDto {
  @ApiProperty({ description: 'Owner profile ID (UUID)' })
  @IsUUID()
  ownerId!: string;

  @ApiProperty({ example: 'Oakwood Residences' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(180)
  name!: string;

  @ApiProperty({ example: '240 Oakwood Dr' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  addressLine!: string;

  @ApiProperty({ example: 'Austin' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  city!: string;

  @ApiProperty({ example: 'TX' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  region!: string;

  @ApiProperty({ example: 'US' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  country!: string;

  @ApiProperty({ enum: PropertyType, example: PropertyType.APARTMENT_BUILDING })
  @IsEnum(PropertyType)
  type!: PropertyType;

  @ApiPropertyOptional({ example: 'Modern mid-rise apartment building.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @ApiProperty({ enum: ManagementFeeType, example: ManagementFeeType.PERCENTAGE })
  @IsEnum(ManagementFeeType)
  managementFeeType!: ManagementFeeType;

  @ApiProperty({
    description:
      'Integer minor units: cents for FIXED (e.g., 25000 = $250.00), basis points 0..10000 for PERCENTAGE (e.g., 850 = 8.50%).',
    example: 800,
    minimum: 0,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  managementFeeValue!: number;

  @ApiPropertyOptional({ example: 30.267153, minimum: -90, maximum: 90 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude?: number;

  @ApiPropertyOptional({ example: -97.743057, minimum: -180, maximum: 180 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
