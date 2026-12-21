import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UnitStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateUnitDto {
  @ApiProperty({ example: '401' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  unitNumber!: string;

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  floor?: number;

  @ApiProperty({ example: 2, minimum: 0 })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  bedrooms!: number;

  @ApiProperty({ example: 1.5, minimum: 0 })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  bathrooms!: number;

  @ApiPropertyOptional({ example: 84.5, minimum: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  sizeSqm?: number;

  @ApiProperty({
    description: 'Base monthly rent in integer minor units / cents (e.g., 150000 = $1,500.00)',
    example: 185000,
    minimum: 0,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  baseRent!: number;

  @ApiPropertyOptional({ type: [String], example: ['AC', 'Balcony', 'Parking'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  amenities?: string[];

  @ApiPropertyOptional({
    enum: [UnitStatus.VACANT, UnitStatus.UNDER_MAINTENANCE],
    default: UnitStatus.VACANT,
    description:
      'Manual creation only supports VACANT or UNDER_MAINTENANCE (OCCUPIED is lease-managed).',
  })
  @IsOptional()
  @IsEnum(UnitStatus)
  status?: UnitStatus;
}
