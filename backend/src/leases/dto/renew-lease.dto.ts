import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, MaxLength, Min } from 'class-validator';

export class RenewLeaseDto {
  @ApiProperty({ description: 'New end date (YYYY-MM-DD)', example: '2028-12-31' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'newEndDate must be in YYYY-MM-DD format.' })
  newEndDate!: string;

  @ApiPropertyOptional({
    description: 'Optional updated monthly rent in integer minor units / cents',
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  newRentAmount?: number;

  @ApiPropertyOptional({
    description: 'Optional updated deposit amount in integer minor units / cents',
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  newDepositAmount?: number;

  @ApiPropertyOptional({ description: 'Optional updated lease terms' })
  @IsOptional()
  @IsString()
  @MaxLength(10000)
  terms?: string;
}
