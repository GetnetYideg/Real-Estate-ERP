import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

export class CollectionRateQueryDto {
  @ApiProperty({ description: 'Target month in YYYY-MM format', example: '2026-12' })
  @IsString()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'month must be in YYYY-MM format.' })
  month!: string;
}

export class TenantStatementQueryDto {
  @ApiProperty({ description: 'Start date (YYYY-MM-DD)', example: '2026-01-01' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be in YYYY-MM-DD format.' })
  from!: string;

  @ApiProperty({ description: 'End date (YYYY-MM-DD)', example: '2026-12-31' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be in YYYY-MM-DD format.' })
  to!: string;

  @ApiPropertyOptional({ enum: ['json', 'pdf'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'pdf'])
  format: 'json' | 'pdf' = 'json';
}
