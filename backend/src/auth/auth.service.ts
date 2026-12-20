import { BadRequestException, Injectable } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { InvitationsService } from '../invitations/invitations.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/audit.actions';
import { validatePasswordStrength } from '../common/utils/password.util';
import { RequestMeta } from '../common/types/auth.types';
import { ActivateAccountDto } from './dto/activate-account.dto';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invitationsService: InvitationsService,
    private readonly auditService: AuditService,
  ) {}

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
}
