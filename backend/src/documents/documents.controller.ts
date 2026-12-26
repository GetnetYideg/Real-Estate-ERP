import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { DocumentCategory, DocumentEntityType, Role } from '@prisma/client';
import { Request, Response } from 'express';
import { AuthenticatedUser, CurrentUser, Roles } from '../common';
import { extractRequestMeta } from '../common/utils/request.util';
import { DocumentsService } from './documents.service';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';
import { UploadedFilePayload } from './storage/storage.interface';

@ApiTags('Documents')
@ApiBearerAuth()
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  @Post()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.TENANT, Role.VENDOR)
  @UseInterceptors(FileInterceptor('file'))
  @HttpCode(HttpStatus.CREATED)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Upload a document (pdf, jpg, png, webp; verified by magic bytes). TENANT/VENDOR allowed only on their own/assigned WORK_ORDER.',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['entityType', 'entityId', 'category', 'file'],
      properties: {
        entityType: { type: 'string', enum: Object.values(DocumentEntityType) },
        entityId: { type: 'string', format: 'uuid' },
        category: { type: 'string', enum: Object.values(DocumentCategory) },
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Document uploaded' })
  @ApiResponse({
    status: 400,
    description: 'Invalid file type, mismatched signature, or empty file',
  })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Target entity not found' })
  @ApiResponse({ status: 413, description: 'File exceeds maximum allowed size' })
  async upload(
    @Body() dto: UploadDocumentDto,
    @UploadedFile() file: UploadedFilePayload | undefined,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.documentsService.upload(dto, file, requester, extractRequestMeta(req));
  }

  @Get()
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT, Role.VENDOR)
  @ApiOperation({ summary: 'List documents for an entity (ownership-checked)' })
  @ApiResponse({ status: 200, description: 'Document metadata list' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Entity not found' })
  async findAll(
    @Query() query: ListDocumentsQueryDto,
    @CurrentUser() requester: AuthenticatedUser,
  ) {
    return this.documentsService.findAll(query, requester);
  }

  @Get(':id/download')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER, Role.ACCOUNTANT, Role.OWNER, Role.TENANT, Role.VENDOR)
  @ApiOperation({ summary: 'Download a document stream (authenticated & ownership-checked)' })
  @ApiResponse({ status: 200, description: 'Binary file stream' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.documentsService.download(id, requester);
    res.setHeader('Content-Type', result.document.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${result.safeFilename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Length', String(result.document.sizeBytes));
    result.stream.pipe(res);
  }

  @Delete(':id')
  @Roles(Role.ADMIN, Role.PROPERTY_MANAGER)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete a document record and stored file (ADMIN, PROPERTY_MANAGER)' })
  @ApiResponse({ status: 200, description: 'Document deleted' })
  @ApiResponse({ status: 403, description: 'Forbidden' })
  @ApiResponse({ status: 404, description: 'Document not found' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() requester: AuthenticatedUser,
    @Req() req: Request,
  ) {
    return this.documentsService.remove(id, requester, extractRequestMeta(req));
  }
}
