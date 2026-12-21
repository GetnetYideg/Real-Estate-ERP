import { BadRequestException, ForbiddenException, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentCategory, DocumentEntityType, Role, UserStatus } from '@prisma/client';
import { Readable } from 'stream';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { DocumentsService } from './documents.service';
import { StorageService } from './storage/storage.interface';

describe('DocumentsService', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const ownerUser: AuthenticatedUser = {
    id: 'owner-user-1',
    email: 'owner1@example.com',
    role: Role.OWNER,
    status: UserStatus.ACTIVE,
  };

  const tenantUser: AuthenticatedUser = {
    id: 'tenant-user-1',
    email: 'tenant1@example.com',
    role: Role.TENANT,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    document: { create: jest.fn(), delete: jest.fn() },
  };

  const prismaMock = {
    property: { findFirst: jest.fn() },
    unit: { findFirst: jest.fn() },
    owner: { findFirst: jest.fn() },
    tenant: { findFirst: jest.fn() },
    document: { findMany: jest.fn(), findUnique: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const auditMock = {
    log: jest.fn(),
  };

  const configMock = {
    get: jest.fn().mockReturnValue({ path: './uploads', maxUploadSizeBytes: 1024 }),
  };

  const saveMock = jest.fn<Promise<void>, [string, Buffer]>().mockResolvedValue(undefined);
  const getStreamMock = jest.fn<Promise<Readable>, [string]>();
  const deleteMock = jest.fn<Promise<void>, [string]>().mockResolvedValue(undefined);

  const storageMock: StorageService = {
    save: saveMock,
    getStream: getStreamMock,
    delete: deleteMock,
  };

  let service: DocumentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new DocumentsService(
      prismaMock as unknown as PrismaService,
      auditMock as unknown as AuditService,
      configMock as unknown as ConfigService,
      storageMock,
    );
  });

  it('rejects disallowed file extensions', async () => {
    await expect(
      service.upload(
        {
          entityType: DocumentEntityType.PROPERTY,
          entityId: 'prop-1',
          category: DocumentCategory.OTHER,
        },
        {
          originalname: 'script.sh',
          mimetype: 'application/x-sh',
          size: 16,
          buffer: Buffer.from('#!/bin/sh\necho hi'),
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects a file renamed to .pdf whose magic bytes are not a real PDF', async () => {
    await expect(
      service.upload(
        {
          entityType: DocumentEntityType.PROPERTY,
          entityId: 'prop-1',
          category: DocumentCategory.TITLE_DEED,
        },
        {
          originalname: 'fake.pdf',
          mimetype: 'application/pdf',
          size: 20,
          buffer: Buffer.from('not really a pdf file'),
        },
        manager,
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects files over maxUploadSizeBytes (413)', async () => {
    const bigPdf = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 0x20)]);
    await expect(
      service.upload(
        {
          entityType: DocumentEntityType.PROPERTY,
          entityId: 'prop-1',
          category: DocumentCategory.TITLE_DEED,
        },
        {
          originalname: 'big.pdf',
          mimetype: 'application/pdf',
          size: bigPdf.length,
          buffer: bigPdf,
        },
        manager,
      ),
    ).rejects.toThrow(PayloadTooLargeException);
  });

  it('saves valid PDF with random storedName and writes audit log', async () => {
    const validPdf = Buffer.from('%PDF-1.7\n%valid\n', 'ascii');
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      owner: { userId: 'owner-user-1' },
    });
    txMock.document.create.mockResolvedValue({
      id: 'doc-1',
      entityType: DocumentEntityType.PROPERTY,
      entityId: 'prop-1',
      category: DocumentCategory.TITLE_DEED,
      originalName: 'deed.pdf',
      mimeType: 'application/pdf',
      sizeBytes: validPdf.length,
      uploadedById: manager.id,
      createdAt: new Date(),
    });

    const result = await service.upload(
      {
        entityType: DocumentEntityType.PROPERTY,
        entityId: 'prop-1',
        category: DocumentCategory.TITLE_DEED,
      },
      {
        originalname: '../../deed.pdf',
        mimetype: 'application/pdf',
        size: validPdf.length,
        buffer: validPdf,
      },
      manager,
    );

    expect(saveMock).toHaveBeenCalledTimes(1);
    const savedName = saveMock.mock.calls[0][0];
    expect(savedName).toMatch(/^[a-f0-9-]+\.pdf$/);
    expect(savedName).not.toContain('deed');
    expect(result.originalName).toBe('deed.pdf');
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.DOCUMENT_UPLOADED, entityId: 'doc-1' }),
      txMock,
    );
  });

  it('cleans up stored file if DB transaction fails after save', async () => {
    const validPdf = Buffer.from('%PDF-1.7\n', 'ascii');
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-1',
      owner: { userId: 'owner-user-1' },
    });
    txMock.document.create.mockRejectedValue(new Error('DB crash'));

    await expect(
      service.upload(
        {
          entityType: DocumentEntityType.PROPERTY,
          entityId: 'prop-1',
          category: DocumentCategory.TITLE_DEED,
        },
        {
          originalname: 'deed.pdf',
          mimetype: 'application/pdf',
          size: validPdf.length,
          buffer: validPdf,
        },
        manager,
      ),
    ).rejects.toThrow('DB crash');

    expect(deleteMock).toHaveBeenCalledTimes(1);
  });

  it('forbids OWNER from downloading another owner property document (403)', async () => {
    prismaMock.document.findUnique.mockResolvedValue({
      id: 'doc-2',
      entityType: DocumentEntityType.PROPERTY,
      entityId: 'prop-2',
      storedName: 'abc.pdf',
      originalName: 'deed.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 100,
    });
    prismaMock.property.findFirst.mockResolvedValue({
      id: 'prop-2',
      owner: { userId: 'other-owner' },
    });

    await expect(service.download('doc-2', ownerUser)).rejects.toThrow(ForbiddenException);
  });

  it('allows TENANT to download their own tenant document', async () => {
    const stream = Readable.from([Buffer.from('%PDF-1.7\n')]);
    prismaMock.document.findUnique.mockResolvedValue({
      id: 'doc-t1',
      entityType: DocumentEntityType.TENANT,
      entityId: 'tenant-1',
      storedName: 'abc.pdf',
      originalName: 'id.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 9,
    });
    prismaMock.tenant.findFirst.mockResolvedValue({
      id: 'tenant-1',
      userId: tenantUser.id,
    });
    getStreamMock.mockResolvedValue(stream);

    const download = await service.download('doc-t1', tenantUser);
    expect(download.safeFilename).toBe('id.pdf');
    expect(download.stream).toBe(stream);
  });
});
