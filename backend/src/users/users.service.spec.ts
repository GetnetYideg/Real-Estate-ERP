import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role, UserStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common/types/auth.types';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

describe('UsersService (invitations)', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const admin: AuthenticatedUser = {
    id: 'admin-1',
    email: 'admin@example.com',
    role: Role.ADMIN,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    user: { create: jest.fn(), update: jest.fn() },
    owner: { create: jest.fn() },
    tenant: { create: jest.fn() },
    vendor: { create: jest.fn() },
    staffProfile: { create: jest.fn() },
    refreshToken: { updateMany: jest.fn() },
  };

  const prismaMock = {
    user: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const invitationsMock = {
    createInvitation: jest.fn(),
    invalidatePendingInvitations: jest.fn(),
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

  let service: UsersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new UsersService(
      prismaMock as unknown as PrismaService,
      invitationsMock as unknown as InvitationsService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('forbids PROPERTY_MANAGER from inviting ADMIN, ACCOUNTANT, or PROPERTY_MANAGER', async () => {
    for (const forbiddenRole of [Role.ADMIN, Role.ACCOUNTANT, Role.PROPERTY_MANAGER]) {
      await expect(
        service.inviteUser(
          { email: 'staff@example.com', name: 'Staff', role: forbiddenRole },
          manager,
        ),
      ).rejects.toThrow(ForbiddenException);
    }
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
    expect(auditMock.log).toHaveBeenCalledTimes(3);
  });

  it('rejects duplicate email with 409 Conflict', async () => {
    prismaMock.user.findUnique.mockResolvedValue({ id: 'existing-1' });

    await expect(
      service.inviteUser({ email: 'dup@example.com', name: 'Dup', role: Role.TENANT }, admin),
    ).rejects.toThrow(ConflictException);
  });

  it('creates PENDING user, profile, invitation, and audit log in one transaction', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    const createdUser = {
      id: 'new-tenant',
      email: 'tenant@example.com',
      role: Role.TENANT,
      status: UserStatus.PENDING,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const expiresAt = new Date(Date.now() + 48 * 3600 * 1000);
    txMock.user.create.mockResolvedValue(createdUser);
    invitationsMock.createInvitation.mockResolvedValue({
      invitation: { id: 'inv-1', expiresAt },
      rawToken: 'raw-token-value',
      expiresInHours: 48,
    });

    const result = await service.inviteUser(
      { email: 'TENANT@example.com', name: 'New Tenant', role: Role.TENANT },
      manager,
    );

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(txMock.tenant.create).toHaveBeenCalledTimes(1);
    expect(invitationsMock.createInvitation).toHaveBeenCalledWith(txMock, 'new-tenant', 'mgr-1');
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_INVITED', entityId: 'new-tenant' }),
      txMock,
    );
    expect(mailMock.sendInvitationEmail).toHaveBeenCalledTimes(1);
    expect(result.user.status).toBe(UserStatus.PENDING);
    expect(result.emailSent).toBe(true);
    expect(JSON.stringify(result)).not.toContain('raw-token-value');
  });

  it('prevents an ADMIN from disabling their own account', async () => {
    await expect(
      service.updateUserStatus(admin.id, { status: UserStatus.DISABLED }, admin),
    ).rejects.toThrow(BadRequestException);
  });

  it('disables a user, revokes all refresh tokens, and writes audit log in one transaction', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'tenant-1',
      email: 'tenant@example.com',
      role: Role.TENANT,
      status: UserStatus.ACTIVE,
      passwordHash: '$argon2id$hash',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    txMock.user.update.mockResolvedValue({
      id: 'tenant-1',
      email: 'tenant@example.com',
      role: Role.TENANT,
      status: UserStatus.DISABLED,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await service.updateUserStatus(
      'tenant-1',
      { status: UserStatus.DISABLED },
      admin,
    );

    expect(result.status).toBe(UserStatus.DISABLED);
    expect(txMock.refreshToken.updateMany).toHaveBeenCalledTimes(1);
    const revokeCall = txMock.refreshToken.updateMany.mock.calls[0] as [
      { where: { userId: string; revokedAt: null } },
    ];
    expect(revokeCall[0].where).toEqual({ userId: 'tenant-1', revokedAt: null });
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'USER_DISABLED', entityId: 'tenant-1' }),
      txMock,
    );
  });
});
