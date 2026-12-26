import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Document, DocumentEntityType, Prisma, Role } from '@prisma/client';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import {
  detectAllowedFileType,
  getAllowedMimeForExtension,
  sanitizeDisplayFilename,
} from '../common/utils/file-signature.util';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';
import { UploadDocumentDto } from './dto/upload-document.dto';
import { STORAGE_SERVICE, StorageService, UploadedFilePayload } from './storage/storage.interface';

const DOCUMENT_SELECT = {
  id: true,
  entityType: true,
  entityId: true,
  category: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  uploadedById: true,
  createdAt: true,
} satisfies Prisma.DocumentSelect;

export type DocumentMetadataView = Prisma.DocumentGetPayload<{ select: typeof DOCUMENT_SELECT }>;

export interface DocumentDownloadResult {
  document: Document;
  safeFilename: string;
  stream: Readable;
}

@Injectable()
export class DocumentsService {
  private readonly maxUploadSizeBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService,
    @Inject(STORAGE_SERVICE) private readonly storageService: StorageService,
  ) {
    const storage = this.configService.get<AppConfig['storage']>('storage');
    this.maxUploadSizeBytes = storage?.maxUploadSizeBytes ?? 10 * 1024 * 1024;
  }

  async upload(
    dto: UploadDocumentDto,
    file: UploadedFilePayload | undefined,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<DocumentMetadataView> {
    if (!file || !file.buffer) {
      throw new BadRequestException('A file upload is required.');
    }

    if (file.size === 0 || file.buffer.length === 0) {
      throw new BadRequestException('Uploaded file is empty.');
    }

    if (file.size > this.maxUploadSizeBytes || file.buffer.length > this.maxUploadSizeBytes) {
      throw new PayloadTooLargeException(
        `Uploaded file exceeds the maximum allowed size of ${this.maxUploadSizeBytes} bytes.`,
      );
    }

    // Verify both the extension AND actual file content magic bytes.
    const expectedMime = getAllowedMimeForExtension(file.originalname);
    if (!expectedMime) {
      throw new BadRequestException('Only pdf, jpg, png, and webp files are allowed.');
    }

    const detected = detectAllowedFileType(file.buffer);
    if (!detected) {
      throw new BadRequestException(
        'File content does not match an allowed format (pdf, jpg, png, webp).',
      );
    }

    if (detected.mimeType !== expectedMime) {
      throw new BadRequestException('File extension does not match its actual content type.');
    }

    await this.assertEntityExistsAndAccessible(dto.entityType, dto.entityId, requester, true);

    const safeOriginalName = sanitizeDisplayFilename(file.originalname);
    const storedName = `${randomUUID()}.${detected.extension}`;

    await this.storageService.save(storedName, file.buffer);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const doc = await tx.document.create({
          data: {
            entityType: dto.entityType,
            entityId: dto.entityId,
            category: dto.category,
            originalName: safeOriginalName,
            storedName,
            mimeType: detected.mimeType,
            sizeBytes: file.buffer.length,
            uploadedById: requester.id,
          },
          select: DOCUMENT_SELECT,
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.DOCUMENT_UPLOADED,
            entity: 'Document',
            entityId: doc.id,
            after: {
              entityType: doc.entityType,
              entityId: doc.entityId,
              category: doc.category,
              mimeType: doc.mimeType,
              sizeBytes: doc.sizeBytes,
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return doc;
      });
    } catch (error) {
      // Avoid orphaned disk files when metadata persistence fails.
      await this.storageService.delete(storedName).catch(() => undefined);
      throw error;
    }
  }

  async findAll(
    query: ListDocumentsQueryDto,
    requester: AuthenticatedUser,
  ): Promise<DocumentMetadataView[]> {
    await this.assertEntityExistsAndAccessible(query.entityType, query.entityId, requester);

    return this.prisma.document.findMany({
      where: {
        entityType: query.entityType,
        entityId: query.entityId,
      },
      select: DOCUMENT_SELECT,
      orderBy: { createdAt: 'desc' },
    });
  }

  async download(id: string, requester: AuthenticatedUser): Promise<DocumentDownloadResult> {
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) {
      throw new NotFoundException('Document not found.');
    }

    await this.assertEntityExistsAndAccessible(doc.entityType, doc.entityId, requester);

    const stream = await this.storageService.getStream(doc.storedName);
    return {
      document: doc,
      safeFilename: sanitizeDisplayFilename(doc.originalName),
      stream,
    };
  }

  async remove(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const doc = await this.prisma.document.findUnique({ where: { id } });
    if (!doc) {
      throw new NotFoundException('Document not found.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.document.delete({ where: { id: doc.id } });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.DOCUMENT_DELETED,
          entity: 'Document',
          entityId: doc.id,
          before: {
            entityType: doc.entityType,
            entityId: doc.entityId,
            category: doc.category,
            mimeType: doc.mimeType,
            sizeBytes: doc.sizeBytes,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    await this.storageService.delete(doc.storedName);

    return { message: 'Document deleted successfully.' };
  }

  private async assertEntityExistsAndAccessible(
    entityType: DocumentEntityType,
    entityId: string,
    requester: AuthenticatedUser,
    isUpload = false,
  ): Promise<void> {
    const isStaff =
      requester.role === Role.ADMIN ||
      requester.role === Role.PROPERTY_MANAGER ||
      requester.role === Role.ACCOUNTANT;

    if (
      isUpload &&
      (requester.role === Role.TENANT || requester.role === Role.VENDOR) &&
      entityType !== DocumentEntityType.WORK_ORDER
    ) {
      throw new ForbiddenException('Only staff may upload documents for this entity type.');
    }

    switch (entityType) {
      case DocumentEntityType.PROPERTY: {
        const property = await this.prisma.property.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { id: true, owner: { select: { userId: true } } },
        });
        if (!property) {
          throw new NotFoundException('Property not found.');
        }
        if (isStaff) return;
        if (requester.role === Role.OWNER && property.owner.userId === requester.id) return;
        throw new ForbiddenException('You do not have permission to access these documents.');
      }

      case DocumentEntityType.UNIT: {
        const unit = await this.prisma.unit.findFirst({
          where: { id: entityId, deletedAt: null, property: { deletedAt: null } },
          select: { id: true, property: { select: { owner: { select: { userId: true } } } } },
        });
        if (!unit) {
          throw new NotFoundException('Unit not found.');
        }
        if (isStaff) return;
        if (requester.role === Role.OWNER && unit.property.owner.userId === requester.id) return;
        throw new ForbiddenException('You do not have permission to access these documents.');
      }

      case DocumentEntityType.OWNER: {
        const owner = await this.prisma.owner.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { id: true, userId: true },
        });
        if (!owner) {
          throw new NotFoundException('Owner not found.');
        }
        if (isStaff) return;
        if (requester.role === Role.OWNER && owner.userId === requester.id) return;
        throw new ForbiddenException('You do not have permission to access these documents.');
      }

      case DocumentEntityType.TENANT: {
        const tenant = await this.prisma.tenant.findFirst({
          where: { id: entityId, deletedAt: null },
          select: { id: true, userId: true },
        });
        if (!tenant) {
          throw new NotFoundException('Tenant not found.');
        }
        if (isStaff) return;
        if (requester.role === Role.TENANT && tenant.userId === requester.id) return;
        throw new ForbiddenException('You do not have permission to access these documents.');
      }

      case DocumentEntityType.WORK_ORDER: {
        const wo = await this.prisma.workOrder.findUnique({
          where: { id: entityId },
          select: {
            id: true,
            tenant: { select: { userId: true } },
            vendor: { select: { userId: true } },
            property: { select: { owner: { select: { userId: true } } } },
          },
        });
        if (!wo) {
          throw new NotFoundException('Work order not found.');
        }
        if (isStaff) return;
        if (requester.role === Role.TENANT && wo.tenant?.userId === requester.id) return;
        if (requester.role === Role.VENDOR && wo.vendor?.userId === requester.id) return;
        if (!isUpload && requester.role === Role.OWNER && wo.property.owner.userId === requester.id)
          return;
        throw new ForbiddenException('You do not have permission to access these documents.');
      }
    }
  }
}
