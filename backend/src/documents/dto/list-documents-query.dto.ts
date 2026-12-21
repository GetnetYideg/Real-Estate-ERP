import { ApiProperty } from '@nestjs/swagger';
import { DocumentEntityType } from '@prisma/client';
import { IsEnum, IsUUID } from 'class-validator';

export class ListDocumentsQueryDto {
  @ApiProperty({ enum: DocumentEntityType })
  @IsEnum(DocumentEntityType)
  entityType!: DocumentEntityType;

  @ApiProperty({ description: 'Target entity ID (UUID)' })
  @IsUUID()
  entityId!: string;
}
