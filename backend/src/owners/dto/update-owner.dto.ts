import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsNotEmpty, IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateOwnerDto {
  @ApiPropertyOptional({ example: 'Riverbend Holdings LLC' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name?: string;

  @ApiPropertyOptional({ example: '+15559876543' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @ApiPropertyOptional({ example: '300 Congress Ave, Austin, TX' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @ApiPropertyOptional({ description: 'Bank details JSON object' })
  @IsOptional()
  @IsObject()
  bankDetails?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    description: 'Activate/deactivate owner (staff only; rejected if owner has active properties)',
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
