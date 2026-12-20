import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { hashToken } from '../common/utils/crypto.util';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationsService } from './invitations.service';

describe('InvitationsService', () => {
  const prismaMock = {
    invitation: {
      findUnique: jest.fn(),
    },
  };

  const configMock = {
    get: jest.fn().mockReturnValue({ invitationExpiresHours: 48, passwordResetExpiresMinutes: 60 }),
  };

  let service: InvitationsService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new InvitationsService(
      prismaMock as unknown as PrismaService,
      configMock as unknown as ConfigService,
    );
  });

  it('stores only SHA-256 hash when creating an invitation', async () => {
    const createMock = jest.fn<
      Promise<{ id: string }>,
      [{ data: { tokenHash: string; expiresAt: Date; userId: string } }]
    >((args) => Promise.resolve({ id: 'inv-1', ...args.data }));
    const tx = { invitation: { create: createMock } } as unknown as Prisma.TransactionClient;

    const result = await service.createInvitation(tx, 'user-1', 'admin-1');

    expect(result.rawToken).toBeDefined();
    expect(createMock).toHaveBeenCalledTimes(1);
    const savedData = createMock.mock.calls[0][0].data;
    expect(savedData.tokenHash).toBe(hashToken(result.rawToken));
    expect(savedData.tokenHash).not.toBe(result.rawToken);
    expect(savedData.userId).toBe('user-1');
    expect(savedData.expiresAt.getTime()).toBeGreaterThan(Date.now() + 47 * 3600 * 1000);
  });

  it('rejects expired invitation tokens', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue({
      id: 'inv-1',
      usedAt: null,
      revokedAt: null,
      expiresAt: new Date(Date.now() - 1000),
      user: { id: 'user-1' },
    });

    await expect(service.validateRawToken('expired-token')).rejects.toThrow(BadRequestException);
  });

  it('rejects already-used invitation tokens', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue({
      id: 'inv-1',
      usedAt: new Date(),
      revokedAt: null,
      expiresAt: new Date(Date.now() + 3600 * 1000),
      user: { id: 'user-1' },
    });

    await expect(service.validateRawToken('used-token')).rejects.toThrow(BadRequestException);
  });

  it('rejects revoked invitation tokens', async () => {
    prismaMock.invitation.findUnique.mockResolvedValue({
      id: 'inv-1',
      usedAt: null,
      revokedAt: new Date(),
      expiresAt: new Date(Date.now() + 3600 * 1000),
      user: { id: 'user-1' },
    });

    await expect(service.validateRawToken('revoked-token')).rejects.toThrow(BadRequestException);
  });
});
