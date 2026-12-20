import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { hashToken } from '../common/utils/crypto.util';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const txMock = {
    invitation: { updateMany: jest.fn() },
    user: { update: jest.fn() },
    refreshToken: { create: jest.fn(), updateMany: jest.fn() },
    passwordReset: { updateMany: jest.fn(), create: jest.fn() },
  };

  const prismaMock = {
    user: { findUnique: jest.fn() },
    refreshToken: { findUnique: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    passwordReset: { findUnique: jest.fn() },
    $transaction: jest.fn((fn: (tx: typeof txMock) => Promise<unknown>) => fn(txMock)),
  };

  const invitationsMock = {
    validateRawToken: jest.fn(),
    invalidatePendingInvitations: jest.fn(),
  };

  const auditMock = {
    log: jest.fn(),
  };

  const jwtMock = {
    signAsync: jest.fn().mockResolvedValue('signed-access-token'),
  };

  const mailMock = {
    sendPasswordResetEmail: jest.fn().mockResolvedValue(true),
  };

  const configMock = {
    get: jest.fn((key: string) => {
      if (key === 'appUrl') return 'http://localhost:5173';
      if (key === 'jwt') return { secret: 'test-secret', expiresIn: '15m', refreshExpiresDays: 7 };
      if (key === 'tokens') return { invitationExpiresHours: 48, passwordResetExpiresMinutes: 60 };
      return undefined;
    }),
  };

  let service: AuthService;
  let validPasswordHash: string;

  beforeAll(async () => {
    validPasswordHash = await argon2.hash('StrongPass123!@#', { type: argon2.argon2id });
  });

  beforeEach(() => {
    jest.clearAllMocks();
    service = new AuthService(
      prismaMock as unknown as PrismaService,
      invitationsMock as unknown as InvitationsService,
      auditMock as unknown as AuditService,
      jwtMock as unknown as JwtService,
      mailMock as unknown as MailService,
      configMock as unknown as ConfigService,
    );
  });

  it('activates a PENDING user with argon2 hash and writes audit log', async () => {
    invitationsMock.validateRawToken.mockResolvedValue({
      id: 'inv-1',
      userId: 'user-1',
      user: { id: 'user-1', email: 'new@example.com', status: UserStatus.PENDING },
    });
    txMock.invitation.updateMany.mockResolvedValue({ count: 1 });

    await service.activateAccount({ token: 'valid-token', password: 'StrongNewPassword9!' });

    expect(txMock.user.update).toHaveBeenCalledTimes(1);
    const updateArg = txMock.user.update.mock.calls[0] as [
      { data: { passwordHash: string; status: UserStatus } },
    ];
    expect(updateArg[0].data.status).toBe(UserStatus.ACTIVE);
    expect(updateArg[0].data.passwordHash).toMatch(/^\$argon2id\$/);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.ACCOUNT_ACTIVATED }),
      txMock,
    );
  });

  it('returns the exact same generic error for unknown email, wrong password, and PENDING user', async () => {
    const errors: string[] = [];

    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    await service.login({ email: 'missing@example.com', password: 'Password123!' }).catch((e) => {
      errors.push((e as Error).message);
      expect(e).toBeInstanceOf(UnauthorizedException);
    });

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      email: 'a@example.com',
      role: Role.TENANT,
      status: UserStatus.ACTIVE,
      passwordHash: validPasswordHash,
    });
    await service.login({ email: 'a@example.com', password: 'WrongPassword!' }).catch((e) => {
      errors.push((e as Error).message);
      expect(e).toBeInstanceOf(UnauthorizedException);
    });

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'u-2',
      email: 'pending@example.com',
      role: Role.TENANT,
      status: UserStatus.PENDING,
      passwordHash: null,
    });
    await service
      .login({ email: 'pending@example.com', password: 'StrongPass123!@#' })
      .catch((e) => {
        errors.push((e as Error).message);
        expect(e).toBeInstanceOf(UnauthorizedException);
      });

    expect(errors).toHaveLength(3);
    expect(new Set(errors).size).toBe(1);
  });

  it('logs in ACTIVE user, stores hashed refresh token, and returns access token', async () => {
    prismaMock.user.findUnique.mockResolvedValue({
      id: 'u-1',
      email: 'active@example.com',
      role: Role.TENANT,
      status: UserStatus.ACTIVE,
      passwordHash: validPasswordHash,
    });

    const result = await service.login({
      email: 'active@example.com',
      password: 'StrongPass123!@#',
    });

    expect(result.accessToken).toBe('signed-access-token');
    expect(result.refreshToken).toBeDefined();
    const createCall = txMock.refreshToken.create.mock.calls[0] as [
      { data: { tokenHash: string } },
    ];
    expect(createCall[0].data.tokenHash).toBe(hashToken(result.refreshToken));
    expect(createCall[0].data.tokenHash).not.toBe(result.refreshToken);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.LOGIN_SUCCESS }),
      txMock,
    );
  });

  it('rotates a valid refresh token', async () => {
    prismaMock.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'u-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 86_400_000),
      deviceInfo: 'jest',
      user: { id: 'u-1', role: Role.TENANT, status: UserStatus.ACTIVE },
    });
    txMock.refreshToken.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.refreshTokens('old-refresh-token');

    expect(result.accessToken).toBe('signed-access-token');
    expect(result.refreshToken).not.toBe('old-refresh-token');
    expect(txMock.refreshToken.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'rt-1', revokedAt: null } }),
    );
    expect(txMock.refreshToken.create).toHaveBeenCalledTimes(1);
  });

  it('revokes ALL user sessions when an already-revoked refresh token is reused', async () => {
    prismaMock.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-old',
      userId: 'u-1',
      revokedAt: new Date(Date.now() - 5000),
      expiresAt: new Date(Date.now() + 86_400_000),
      user: { id: 'u-1', role: Role.TENANT, status: UserStatus.ACTIVE },
    });

    await expect(service.refreshTokens('reused-token')).rejects.toThrow(UnauthorizedException);

    const revokeCall = txMock.refreshToken.updateMany.mock.calls[0] as [
      { where: { userId: string; revokedAt: null }; data: { revokedAt: Date } },
    ];
    expect(revokeCall[0].where).toEqual({ userId: 'u-1', revokedAt: null });
    expect(revokeCall[0].data.revokedAt).toBeInstanceOf(Date);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.REFRESH_TOKEN_REUSED, userId: 'u-1' }),
      txMock,
    );
  });

  it('rejects refresh for DISABLED user', async () => {
    prismaMock.refreshToken.findUnique.mockResolvedValue({
      id: 'rt-1',
      userId: 'u-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 86_400_000),
      user: { id: 'u-1', role: Role.TENANT, status: UserStatus.DISABLED },
    });

    await expect(service.refreshTokens('token')).rejects.toThrow(UnauthorizedException);
    expect(prismaMock.refreshToken.update).toHaveBeenCalledTimes(1);
  });

  it('returns identical generic message for forgot-password whether account exists or not', async () => {
    prismaMock.user.findUnique.mockResolvedValueOnce(null);
    const missing = await service.forgotPassword({ email: 'nobody@example.com' });

    prismaMock.user.findUnique.mockResolvedValueOnce({
      id: 'u-1',
      email: 'real@example.com',
      status: UserStatus.ACTIVE,
    });
    const existing = await service.forgotPassword({ email: 'real@example.com' });

    expect(missing).toEqual(existing);
    expect(mailMock.sendPasswordResetEmail).toHaveBeenCalledTimes(1);
  });

  it('revokes all refresh tokens after password reset', async () => {
    prismaMock.passwordReset.findUnique.mockResolvedValue({
      id: 'pr-1',
      userId: 'u-1',
      usedAt: null,
      expiresAt: new Date(Date.now() + 3600_000),
      user: { id: 'u-1', email: 'real@example.com', status: UserStatus.ACTIVE },
    });
    txMock.passwordReset.updateMany.mockResolvedValue({ count: 1 });

    await service.resetPassword({ token: 'reset-tok', newPassword: 'BrandNewStrongPassword9!' });

    expect(txMock.user.update).toHaveBeenCalledTimes(1);
    const revokeCall = txMock.refreshToken.updateMany.mock.calls[0] as [
      { where: { userId: string; revokedAt: null }; data: { revokedAt: Date } },
    ];
    expect(revokeCall[0].where).toEqual({ userId: 'u-1', revokedAt: null });
    expect(revokeCall[0].data.revokedAt).toBeInstanceOf(Date);
    expect(auditMock.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: AuditAction.PASSWORD_RESET_COMPLETED }),
      txMock,
    );
  });

  it('rejects expired password reset token', async () => {
    prismaMock.passwordReset.findUnique.mockResolvedValue({
      id: 'pr-1',
      userId: 'u-1',
      usedAt: null,
      expiresAt: new Date(Date.now() - 1000),
      user: { id: 'u-1', email: 'real@example.com', status: UserStatus.ACTIVE },
    });

    await expect(
      service.resetPassword({ token: 'expired', newPassword: 'BrandNewStrongPassword9!' }),
    ).rejects.toThrow(BadRequestException);
  });
});
