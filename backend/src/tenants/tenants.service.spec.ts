import { ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role, ScreeningStatus, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { TenantsService } from './tenants.service';

describe('TenantsService', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const tenantUser: AuthenticatedUser = {
    id: 'user-tenant-1',
    email: 'tenant1@example.com',
    role: Role.TENANT,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    user: { create: jest.fn() },
    tenant: { create: jest.fn(), update: jest.fn() },
  };

  const prismaMock = {
    user: { findUnique: jest.fn() },
    tenant: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const invitationsMock = {
    createInvitation: jest.fn(),
  };

  const auditMock = {
    log: jest.fn(),
  };

  const mailMock = {
    sendInvitationEmail: jest.fn().mockResolvedValue(true),
  };

  const configMock = {
    get: jest.fn().mockReturnValue('http://localhost:5173'),
  };

  let service: TenantsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new TenantsService(
      prismaMock as unknown as PrismaService,
      invitationsMock as unknown as InvitationsService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('creates tenant profile and invitation atomically and includes leaseHistory placeholder', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    const expiresAt = new Date(Date.now() + 48 * 3600 * 1000);
    txMock.user.create.mockResolvedValue({
      id: 'u-t1',
      email: 't1@example.com',
      role: Role.TENANT,
      status: UserStatus.PENDING,
    });
    txMock.tenant.create.mockResolvedValue({
      id: 't-1',
      userId: 'u-t1',
      name: 'Tenant One',
      phone: null,
      nationalId: null,
      emergencyContact: null,
      screeningStatus: ScreeningStatus.PENDING,
      screeningNotes: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      user: {
        id: 'u-t1',
        email: 't1@example.com',
        role: Role.TENANT,
        status: UserStatus.PENDING,
      },
    });
    invitationsMock.createInvitation.mockResolvedValue({
      invitation: { id: 'inv-1', expiresAt },
      rawToken: 'tok-tenant',
      expiresInHours: 48,
    });

    const result = await service.create({ email: 't1@example.com', name: 'Tenant One' }, manager);

    expect(result.tenant.leaseHistory).toEqual([]);
    expect(invitationsMock.createInvitation).toHaveBeenCalledWith(txMock, 'u-t1', 'mgr-1');
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.TENANT_CREATED, entityId: 't-1' }),
      txMock,
    );
    expect(mailMock.sendInvitationEmail).toHaveBeenCalledTimes(1);
  });

  it('forbids TENANT from viewing another tenant profile (403)', async () => {
    prismaMock.tenant.findFirst.mockResolvedValue({
      id: 't-2',
      userId: 'other-tenant-user',
      name: 'Other Tenant',
    });

    await expect(service.findOne('t-2', tenantUser)).rejects.toThrow(ForbiddenException);
  });

  it('forbids TENANT from editing restricted fields like screeningStatus or name', async () => {
    prismaMock.tenant.findFirst.mockResolvedValue({
      id: 't-1',
      userId: tenantUser.id,
      name: 'Self Tenant',
      phone: '+15551110000',
      nationalId: 'ID-1',
      emergencyContact: 'Friend',
      screeningStatus: ScreeningStatus.PENDING,
      screeningNotes: null,
      isActive: true,
    });

    await expect(
      service.update('t-1', { screeningStatus: ScreeningStatus.APPROVED }, tenantUser),
    ).rejects.toThrow(ForbiddenException);
  });

  it('allows TENANT to update phone and emergencyContact on their own profile', async () => {
    prismaMock.tenant.findFirst.mockResolvedValue({
      id: 't-1',
      userId: tenantUser.id,
      name: 'Self Tenant',
      phone: '+15551110000',
      nationalId: 'ID-1',
      emergencyContact: 'Old Contact',
      screeningStatus: ScreeningStatus.PENDING,
      screeningNotes: null,
      isActive: true,
    });
    txMock.tenant.update.mockResolvedValue({
      id: 't-1',
      userId: tenantUser.id,
      name: 'Self Tenant',
      phone: '+15559998888',
      nationalId: 'ID-1',
      emergencyContact: 'New Contact',
      screeningStatus: ScreeningStatus.PENDING,
      screeningNotes: null,
      isActive: true,
    });

    const updated = await service.update(
      't-1',
      { phone: '+15559998888', emergencyContact: 'New Contact' },
      tenantUser,
    );

    expect(updated.phone).toBe('+15559998888');
    expect(updated.leaseHistory).toEqual([]);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.TENANT_UPDATED, entityId: 't-1' }),
      txMock,
    );
  });
});
