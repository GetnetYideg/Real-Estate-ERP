import { ConflictException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { OwnersService } from './owners.service';

describe('OwnersService', () => {
  const manager: AuthenticatedUser = {
    id: 'mgr-1',
    email: 'manager@example.com',
    role: Role.PROPERTY_MANAGER,
    status: UserStatus.ACTIVE,
  };

  const ownerUser: AuthenticatedUser = {
    id: 'user-owner-1',
    email: 'owner1@example.com',
    role: Role.OWNER,
    status: UserStatus.ACTIVE,
  };

  const txMock = {
    user: { create: jest.fn() },
    owner: { create: jest.fn(), update: jest.fn() },
  };

  const prismaMock = {
    user: { findUnique: jest.fn() },
    owner: { findMany: jest.fn(), findFirst: jest.fn(), count: jest.fn() },
    property: { count: jest.fn() },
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

  let service: OwnersService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new OwnersService(
      prismaMock as unknown as PrismaService,
      invitationsMock as unknown as InvitationsService,
      auditMock as unknown as AuditService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('creates owner profile and invitation inside one transaction', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    const expiresAt = new Date(Date.now() + 48 * 3600 * 1000);
    txMock.user.create.mockResolvedValue({
      id: 'u-1',
      email: 'new.owner@example.com',
      role: Role.OWNER,
      status: UserStatus.PENDING,
    });
    txMock.owner.create.mockResolvedValue({
      id: 'o-1',
      userId: 'u-1',
      name: 'New Owner',
      phone: '+15550001111',
      address: '1 Main St',
      bankDetails: null,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      user: {
        id: 'u-1',
        email: 'new.owner@example.com',
        role: Role.OWNER,
        status: UserStatus.PENDING,
      },
    });
    invitationsMock.createInvitation.mockResolvedValue({
      invitation: { id: 'inv-1', expiresAt },
      rawToken: 'raw-tok',
      expiresInHours: 48,
    });

    const result = await service.create(
      { email: 'new.owner@example.com', name: 'New Owner', phone: '+15550001111' },
      manager,
    );

    expect(prismaMock.$transaction).toHaveBeenCalledTimes(1);
    expect(invitationsMock.createInvitation).toHaveBeenCalledWith(txMock, 'u-1', 'mgr-1');
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.OWNER_CREATED, entityId: 'o-1' }),
      txMock,
    );
    expect(mailMock.sendInvitationEmail).toHaveBeenCalledTimes(1);
    expect(result.owner.id).toBe('o-1');
    expect(JSON.stringify(result)).not.toContain('raw-tok');
  });

  it('does not send email when invitation creation fails inside transaction', async () => {
    prismaMock.user.findUnique.mockResolvedValue(null);
    txMock.user.create.mockResolvedValue({
      id: 'u-1',
      email: 'fail@example.com',
      role: Role.OWNER,
      status: UserStatus.PENDING,
    });
    txMock.owner.create.mockResolvedValue({ id: 'o-1', userId: 'u-1' });
    invitationsMock.createInvitation.mockRejectedValue(new Error('DB failure'));

    await expect(
      service.create({ email: 'fail@example.com', name: 'Fail Owner' }, manager),
    ).rejects.toThrow('DB failure');

    expect(mailMock.sendInvitationEmail).not.toHaveBeenCalled();
  });

  it('forbids an OWNER from viewing another owner profile (403)', async () => {
    prismaMock.owner.findFirst.mockResolvedValue({
      id: 'o-2',
      userId: 'other-owner-user',
      name: 'Other Owner',
      isActive: true,
    });

    await expect(service.findOne('o-2', ownerUser)).rejects.toThrow(ForbiddenException);
  });

  it('forbids an OWNER from changing isActive on their own profile (403)', async () => {
    prismaMock.owner.findFirst.mockResolvedValue({
      id: 'o-1',
      userId: ownerUser.id,
      name: 'Own Owner',
      phone: null,
      address: null,
      bankDetails: null,
      isActive: true,
    });

    await expect(service.update('o-1', { isActive: false }, ownerUser)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('rejects deactivating an owner who still has active properties (409)', async () => {
    prismaMock.owner.findFirst.mockResolvedValue({
      id: 'o-1',
      userId: 'user-owner-1',
      name: 'Active Owner',
      phone: null,
      address: null,
      bankDetails: null,
      isActive: true,
    });
    prismaMock.property.count.mockResolvedValue(2);

    await expect(service.update('o-1', { isActive: false }, manager)).rejects.toThrow(
      ConflictException,
    );
    expect(prismaMock.$transaction).not.toHaveBeenCalled();
  });

  it('returns paginated owners response with meta', async () => {
    prismaMock.owner.findMany.mockResolvedValue([{ id: 'o-1', name: 'Owner One' }]);
    prismaMock.owner.count.mockResolvedValue(25);

    const res = await service.findAll({ page: 2, limit: 10, search: 'owner' }, manager);

    expect(res.data).toHaveLength(1);
    expect(res.meta).toEqual({ page: 2, limit: 10, total: 25, totalPages: 3 });
  });
});
