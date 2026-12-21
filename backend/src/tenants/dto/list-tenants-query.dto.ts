import { ApiPropertyOptional } from '@nestjs/swagger';
import { ScreeningStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';

export class ListTenantsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Search by tenant name, email, or phone' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(150)
  search?: string;

  @ApiPropertyOptional({ enum: ScreeningStatus })
  @IsOptional()
  @IsEnum(ScreeningStatus)
  screeningStatus?: ScreeningStatus;
}
