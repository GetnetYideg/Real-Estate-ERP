import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, ValidateNested } from 'class-validator';
import { CreateUnitDto } from './create-unit.dto';

export class BulkCreateUnitsDto {
  @ApiProperty({
    type: [CreateUnitDto],
    description: 'Up to 100 units created atomically in a single transaction',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CreateUnitDto)
  units!: CreateUnitDto[];
}
