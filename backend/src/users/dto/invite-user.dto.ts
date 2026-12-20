import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Role } from '@prisma/client';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Transform } from 'class-transformer';

export class InviteUserDto {
  @ApiProperty({ example: 'jane.doe@example.com' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(255)
  email!: string;

  @ApiProperty({ example: 'Jane Doe' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiProperty({ enum: Role, example: Role.TENANT })
  @IsEnum(Role)
  role!: Role;

  @ApiPropertyOptional({ example: '+15551234567' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @ApiPropertyOptional({ description: 'Owner bank details (for OWNER role)' })
  @IsOptional()
  @IsObject()
  bankDetails?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'National ID number (for TENANT role)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  nationalId?: string;

  @ApiPropertyOptional({ description: 'Emergency contact (for TENANT role)' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  emergencyContact?: string;

  @ApiPropertyOptional({ description: 'Service category (for VENDOR role)', example: 'Plumbing' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @ApiPropertyOptional({
    description: 'Job title (for staff roles)',
    example: 'Senior Property Manager',
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  jobTitle?: string;
}
