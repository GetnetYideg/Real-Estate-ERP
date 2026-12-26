import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

export class UpdateMaintenanceSettingsDto {
  @ApiPropertyOptional({
    description: 'Estimated cost threshold (cents) requiring OWNER approval before starting',
    example: 50000,
    minimum: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  ownerApprovalThreshold?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 168, example: 4 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(168)
  slaEmergencyHours?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 720, example: 24 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  slaHighHours?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 720, example: 72 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(720)
  slaMediumHours?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 2160, example: 168 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(2160)
  slaLowHours?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: 90, example: 7 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  unreviewedCompletionDays?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 90, example: 14 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(90)
  tenantChargeDueDays?: number;
}
