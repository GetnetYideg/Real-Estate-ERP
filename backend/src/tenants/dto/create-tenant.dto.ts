import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ScreeningStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEmail, IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateTenantDto {
  @ApiProperty({ example: 'tenant.new@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ example: 'Samira Hassan' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({ example: '+15551112222' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @ApiPropertyOptional({ example: 'ID-987654' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nationalId?: string;

  @ApiPropertyOptional({ example: 'Tariq Hassan (+15551119999)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  emergencyContact?: string;

  @ApiPropertyOptional({ enum: ScreeningStatus, default: ScreeningStatus.PENDING })
  @IsOptional()
  @IsEnum(ScreeningStatus)
  screeningStatus?: ScreeningStatus;

  @ApiPropertyOptional({ example: 'References submitted; awaiting verification.' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  screeningNotes?: string;
}
