import { ApiProperty } from '@nestjs/swagger';
import { DocumentCategory, DocumentEntityType } from '@prisma/client';
import { IsEnum, IsUUID } from 'class-validator';

export class UploadDocumentDto {
  @ApiProperty({ enum: DocumentEntityType, example: DocumentEntityType.PROPERTY })
  @IsEnum(DocumentEntityType)
  entityType!: DocumentEntityType;

  @ApiProperty({ description: 'Target entity ID (UUID)' })
  @IsUUID()
  entityId!: string;

  @ApiProperty({ enum: DocumentCategory, example: DocumentCategory.TITLE_DEED })
  @IsEnum(DocumentCategory)
  category!: DocumentCategory;
}
