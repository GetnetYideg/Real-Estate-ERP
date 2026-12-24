import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class DepositDeductionItemDto {
  @ApiProperty({ example: 'Carpet cleaning and minor wall repair' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  reason!: string;

  @ApiProperty({
    description: 'Deduction amount in integer minor units / cents (> 0)',
    example: 25000,
    minimum: 1,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amount!: number;
}

export class TerminateLeaseDto {
  @ApiProperty({ description: 'Effective termination date (YYYY-MM-DD)', example: '2027-06-30' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'terminationDate must be in YYYY-MM-DD format.' })
  terminationDate!: string;

  @ApiProperty({ example: 'Tenant relocated for work.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;

  @ApiPropertyOptional({ type: [DepositDeductionItemDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DepositDeductionItemDto)
  depositDeductions?: DepositDeductionItemDto[];
}
