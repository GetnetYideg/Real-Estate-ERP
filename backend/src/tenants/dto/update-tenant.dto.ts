import { ApiPropertyOptional } from '@nestjs/swagger';
import { ScreeningStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateTenantDto {
  @ApiPropertyOptional({ description: 'Staff only', example: 'Samira Hassan' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ example: '+15552223333' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @ApiPropertyOptional({ description: 'Staff only', example: 'ID-987654' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nationalId?: string | null;

  @ApiPropertyOptional({ example: 'Tariq Hassan (+15551118888)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  emergencyContact?: string | null;

  @ApiPropertyOptional({ enum: ScreeningStatus, description: 'Staff only' })
  @IsOptional()
  @IsEnum(ScreeningStatus)
  screeningStatus?: ScreeningStatus;

  @ApiPropertyOptional({ description: 'Staff only' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  screeningNotes?: string | null;

  @ApiPropertyOptional({ description: 'Staff only' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
