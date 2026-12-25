import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches } from 'class-validator';

export class RunBillingJobDto {
  @ApiPropertyOptional({
    description: 'Optional calendar date override (YYYY-MM-DD) for dev/demo runs',
    example: '2027-01-15',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date must be in YYYY-MM-DD format.' })
  date?: string;
}
