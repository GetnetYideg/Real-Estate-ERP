import { BadRequestException, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Role, UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationsService } from '../invitations/invitations.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/audit.actions';
import { MailService } from '../mail/mail.service';
import { generateSecureToken, hashToken } from '../common/utils/crypto.util';
import { validatePasswordStrength } from '../common/utils/password.util';
import { JwtPayload, RequestMeta } from '../common/types/auth.types';
import { ActivateAccountDto } from './dto/activate-account.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';

const GENERIC_LOGIN_ERROR = 'Invalid email or password.';
const GENERIC_FORGOT_PASSWORD_MESSAGE =
  'If an active account exists for that email, a password reset link has been sent.';

export interface LoginResult {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
  user: {
    id: string;
    email: string;
    role: Role;
    status: UserStatus;
  };
}

export interface RefreshResult {
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

@Injectable()
export class AuthService {
  private readonly appUrl: string;
  private readonly refreshExpiresDays: number;
  private readonly passwordResetExpiresMinutes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly invitationsService: InvitationsService,
    private readonly auditService: AuditService,
    private readonly jwtService: JwtService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {
    this.appUrl = this.configService.get<string>('appUrl') ?? 'http://localhost:5173';
    const jwt = this.configService.get<AppConfig['jwt']>('jwt');
    const tokens = this.configService.get<AppConfig['tokens']>('tokens');
    this.refreshExpiresDays = jwt?.refreshExpiresDays ?? 7;
    this.passwordResetExpiresMinutes = tokens?.passwordResetExpiresMinutes ?? 60;
  }

  async activateAccount(
    dto: ActivateAccountDto,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const invitation = await this.invitationsService.validateRawToken(dto.token);

    if (
      invitation.user.status !== UserStatus.PENDING &&
      invitation.user.status !== UserStatus.EXPIRED
    ) {
      throw new BadRequestException('Account cannot be activated in its current state.');
    }

    validatePasswordStrength(dto.password, invitation.user.email);

    const passwordHash = await argon2.hash(dto.password, {
      type: argon2.argon2id,
    });

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      // Atomic single-use claim prevents concurrent activation race conditions.
      const claimed = await tx.invitation.updateMany({
        where: {
          id: invitation.id,
          usedAt: null,
          revokedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (claimed.count !== 1) {
        throw new BadRequestException('Invalid, expired, or already-used invitation token.');
      }

      await this.invitationsService.invalidatePendingInvitations(tx, invitation.userId);

      await tx.user.update({
        where: { id: invitation.userId },
        data: {
          passwordHash,
          status: UserStatus.ACTIVE,
        },
      });

      await this.auditService.log(
        {
          userId: invitation.userId,
          action: AuditAction.ACCOUNT_ACTIVATED,
          entity: 'User',
          entityId: invitation.userId,
          before: { status: invitation.user.status },
          after: { status: UserStatus.ACTIVE },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return { message: 'Account activated successfully. You may now log in.' };
  }

  async login(dto: LoginDto, meta: RequestMeta = {}): Promise<LoginResult> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || user.status !== UserStatus.ACTIVE || !user.passwordHash) {
      await this.auditService.log({
        userId: user?.id ?? null,
        action: AuditAction.LOGIN_FAILED,
        entity: 'User',
        entityId: user?.id ?? null,
        after: {
          reason: !user ? 'unknown_email' : `status_${user.status.toLowerCase()}`,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }

    const passwordValid = await argon2.verify(user.passwordHash, dto.password);
    if (!passwordValid) {
      await this.auditService.log({
        userId: user.id,
        action: AuditAction.LOGIN_FAILED,
        entity: 'User',
        entityId: user.id,
        after: { reason: 'invalid_password' },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new UnauthorizedException(GENERIC_LOGIN_ERROR);
    }

    const accessToken = await this.signAccessToken({ sub: user.id, role: user.role });
    const refreshToken = generateSecureToken(48);
    const refreshTokenHash = hashToken(refreshToken);
    const refreshExpiresAt = new Date(Date.now() + this.refreshExpiresDays * 24 * 60 * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          tokenHash: refreshTokenHash,
          expiresAt: refreshExpiresAt,
          deviceInfo: meta.userAgent?.slice(0, 255) ?? null,
        },
      });

      await this.auditService.log(
        {
          userId: user.id,
          action: AuditAction.LOGIN_SUCCESS,
          entity: 'User',
          entityId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return {
      accessToken,
      refreshToken,
      refreshExpiresAt,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        status: user.status,
      },
    };
  }

  async refreshTokens(
    rawRefreshToken: string | undefined,
    meta: RequestMeta = {},
  ): Promise<RefreshResult> {
    if (!rawRefreshToken) {
      throw new UnauthorizedException('Refresh token is missing.');
    }

    const tokenHash = hashToken(rawRefreshToken);
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!stored) {
      throw new UnauthorizedException('Invalid refresh token.');
    }

    // Reuse detection: presenting a previously revoked/rotated token revokes ALL user sessions.
    if (stored.revokedAt !== null) {
      await this.revokeAllUserRefreshTokens(stored.userId, AuditAction.REFRESH_TOKEN_REUSED, meta);
      throw new UnauthorizedException('Refresh token has been revoked. Please log in again.');
    }

    const now = new Date();
    if (stored.expiresAt.getTime() <= now.getTime() || stored.user.status !== UserStatus.ACTIVE) {
      await this.prisma.refreshToken.update({
        where: { id: stored.id },
        data: { revokedAt: now },
      });
      throw new UnauthorizedException('Refresh token expired or account inactive.');
    }

    const newRefreshToken = generateSecureToken(48);
    const newRefreshTokenHash = hashToken(newRefreshToken);
    const refreshExpiresAt = new Date(Date.now() + this.refreshExpiresDays * 24 * 60 * 60 * 1000);

    const rotated = await this.prisma.$transaction(async (tx) => {
      const revoked = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: now },
      });

      if (revoked.count !== 1) {
        return false;
      }

      await tx.refreshToken.create({
        data: {
          userId: stored.userId,
          tokenHash: newRefreshTokenHash,
          expiresAt: refreshExpiresAt,
          deviceInfo: meta.userAgent?.slice(0, 255) ?? stored.deviceInfo,
        },
      });

      return true;
    });

    if (!rotated) {
      await this.revokeAllUserRefreshTokens(stored.userId, AuditAction.REFRESH_TOKEN_REUSED, meta);
      throw new UnauthorizedException('Refresh token has been revoked. Please log in again.');
    }

    const accessToken = await this.signAccessToken({
      sub: stored.user.id,
      role: stored.user.role,
    });

    return {
      accessToken,
      refreshToken: newRefreshToken,
      refreshExpiresAt,
    };
  }

  async logout(
    userId: string,
    rawRefreshToken: string | undefined,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    if (rawRefreshToken) {
      const tokenHash = hashToken(rawRefreshToken);
      await this.prisma.refreshToken.updateMany({
        where: {
          userId,
          tokenHash,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });
    }

    await this.auditService.log({
      userId,
      action: AuditAction.LOGOUT,
      entity: 'User',
      entityId: userId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });

    return { message: 'Logged out successfully.' };
  }

  async forgotPassword(
    dto: ForgotPasswordDto,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({ where: { email } });

    if (!user || user.status !== UserStatus.ACTIVE) {
      return { message: GENERIC_FORGOT_PASSWORD_MESSAGE };
    }

    const rawToken = generateSecureToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + this.passwordResetExpiresMinutes * 60 * 1000);

    await this.prisma.$transaction(async (tx) => {
      await tx.passwordReset.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });

      await tx.passwordReset.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
        },
      });

      await this.auditService.log(
        {
          userId: user.id,
          action: AuditAction.PASSWORD_RESET_REQUESTED,
          entity: 'User',
          entityId: user.id,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    const resetUrl = `${this.appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
    await this.mailService.sendPasswordResetEmail({
      to: user.email,
      resetUrl,
      expiresInMinutes: this.passwordResetExpiresMinutes,
    });

    return { message: GENERIC_FORGOT_PASSWORD_MESSAGE };
  }

  async resetPassword(dto: ResetPasswordDto, meta: RequestMeta = {}): Promise<{ message: string }> {
    const tokenHash = hashToken(dto.token);
    const resetRecord = await this.prisma.passwordReset.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    const now = new Date();
    if (
      !resetRecord ||
      resetRecord.usedAt !== null ||
      resetRecord.expiresAt.getTime() <= now.getTime()
    ) {
      throw new BadRequestException('Invalid, expired, or already-used password reset token.');
    }

    if (resetRecord.user.status !== UserStatus.ACTIVE) {
      throw new BadRequestException('Account cannot reset password in its current state.');
    }

    validatePasswordStrength(dto.newPassword, resetRecord.user.email);

    const passwordHash = await argon2.hash(dto.newPassword, {
      type: argon2.argon2id,
    });

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.passwordReset.updateMany({
        where: {
          id: resetRecord.id,
          usedAt: null,
          expiresAt: { gt: now },
        },
        data: { usedAt: now },
      });

      if (claimed.count !== 1) {
        throw new BadRequestException('Invalid, expired, or already-used password reset token.');
      }

      await tx.passwordReset.updateMany({
        where: { userId: resetRecord.userId, usedAt: null },
        data: { usedAt: now },
      });

      await tx.user.update({
        where: { id: resetRecord.userId },
        data: { passwordHash },
      });

      // Revoke every active session after a password reset.
      await tx.refreshToken.updateMany({
        where: { userId: resetRecord.userId, revokedAt: null },
        data: { revokedAt: now },
      });

      await this.auditService.log(
        {
          userId: resetRecord.userId,
          action: AuditAction.PASSWORD_RESET_COMPLETED,
          entity: 'User',
          entityId: resetRecord.userId,
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return {
      message: 'Password has been reset successfully. Please log in with your new password.',
    };
  }

  async getMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        role: true,
        status: true,
        createdAt: true,
        updatedAt: true,
        ownerProfile: true,
        tenantProfile: true,
        vendorProfile: true,
        staffProfile: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('User not found.');
    }

    return user;
  }

  async changePassword(
    userId: string,
    dto: ChangePasswordDto,
    currentRefreshToken: string | undefined,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Account not eligible for password change.');
    }

    const valid = await argon2.verify(user.passwordHash, dto.currentPassword);
    if (!valid) {
      throw new BadRequestException('Current password is incorrect.');
    }

    validatePasswordStrength(dto.newPassword, user.email);
    const newHash = await argon2.hash(dto.newPassword, { type: argon2.argon2id });
    const keepTokenHash = currentRefreshToken ? hashToken(currentRefreshToken) : null;

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: newHash },
      });

      await tx.refreshToken.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
          ...(keepTokenHash ? { tokenHash: { not: keepTokenHash } } : {}),
        },
        data: { revokedAt: new Date() },
      });

      await this.auditService.log(
        {
          userId: user.id,
          action: AuditAction.PASSWORD_CHANGED,
          entity: 'User',
          entityId: user.id,
          after: { otherSessionsRevoked: true },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return { message: 'Password updated successfully.' };
  }

  private async signAccessToken(payload: JwtPayload): Promise<string> {
    return this.jwtService.signAsync(payload);
  }

  private async revokeAllUserRefreshTokens(
    userId: string,
    action: (typeof AuditAction)['REFRESH_TOKEN_REUSED'],
    meta: RequestMeta,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await this.auditService.log(
        {
          userId,
          action,
          entity: 'RefreshToken',
          entityId: userId,
          after: { allSessionsRevoked: true },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });
  }
}
