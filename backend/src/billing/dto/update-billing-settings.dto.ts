import { ApiPropertyOptional } from '@nestjs/swagger';
import { LateFeeType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateBillingSettingsDto {
  @ApiPropertyOptional({ minimum: 0, maximum: 60, example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(60)
  gracePeriodDays?: number;

  @ApiPropertyOptional({ enum: LateFeeType, example: LateFeeType.FLAT })
  @IsOptional()
  @IsEnum(LateFeeType)
  lateFeeType?: LateFeeType;

  @ApiPropertyOptional({
    description:
      'Integer cents when FLAT (e.g., 5000 = $50.00); basis points 0..10000 when PERCENTAGE (e.g., 500 = 5.00%)',
    minimum: 0,
    example: 5000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lateFeeValue?: number;

  @ApiPropertyOptional({
    nullable: true,
    minimum: 0,
    description: 'Optional maximum late fee cap in integer cents',
    example: 15000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  lateFeeCap?: number | null;

  @ApiPropertyOptional({ minimum: 0, maximum: 30, example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(30)
  invoiceLeadDays?: number;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be a 3-letter ISO 4217 code.' })
  currency?: string;

  @ApiPropertyOptional({ example: 'INV', maxLength: 10 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z0-9-]{2,10}$/, {
    message: 'invoiceNumberPrefix must be 2-10 uppercase alphanumeric or hyphen characters.',
  })
  @MaxLength(10)
  invoiceNumberPrefix?: string;

  @ApiPropertyOptional({ example: 'RCP', maxLength: 10 })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z0-9-]{2,10}$/, {
    message: 'receiptNumberPrefix must be 2-10 uppercase alphanumeric or hyphen characters.',
  })
  @MaxLength(10)
  receiptNumberPrefix?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  exemptDepositFromLateFee?: boolean;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  overpaymentAsCredit?: boolean;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: 2000,
    description: 'Instructions shown in the Tenant Portal explaining how to pay rent',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  paymentInstructions?: string | null;
}
