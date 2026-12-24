import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export class CreateLeaseDto {
  @ApiProperty({ description: 'Unit ID (UUID)' })
  @IsUUID()
  unitId!: string;

  @ApiProperty({ description: 'Tenant profile ID (UUID)' })
  @IsUUID()
  tenantId!: string;

  @ApiProperty({ description: 'Lease start date (YYYY-MM-DD)', example: '2027-01-01' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate must be in YYYY-MM-DD format.' })
  startDate!: string;

  @ApiProperty({ description: 'Lease end date (YYYY-MM-DD)', example: '2027-12-31' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'endDate must be in YYYY-MM-DD format.' })
  endDate!: string;

  @ApiProperty({
    description: 'Monthly rent in integer minor units / cents (e.g., 185000 = $1,850.00)',
    example: 185000,
    minimum: 0,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  rentAmount!: number;

  @ApiProperty({
    description: 'Security deposit in integer minor units / cents',
    example: 185000,
    minimum: 0,
  })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  depositAmount!: number;

  @ApiProperty({ description: 'Day of month rent is billed (1-28)', minimum: 1, maximum: 28 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  billingDay!: number;

  @ApiPropertyOptional({ description: 'ISO 4217 currency code', default: 'USD', example: 'USD' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code.' })
  currency?: string;

  @ApiPropertyOptional({ description: 'Optional lease terms and notes' })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  terms?: string;
}
