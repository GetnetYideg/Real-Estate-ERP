import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Invitation, Prisma } from '@prisma/client';
import { AppConfig } from '../config/configuration';
import { PrismaService } from '../prisma/prisma.service';
import { generateSecureToken, hashToken } from '../common/utils/crypto.util';

export interface CreatedInvitation {
  invitation: Invitation;
  rawToken: string;
  expiresInHours: number;
}

@Injectable()
export class InvitationsService {
  private readonly expiresHours: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {
    const tokens = this.configService.get<AppConfig['tokens']>('tokens');
    this.expiresHours = tokens?.invitationExpiresHours ?? 48;
  }

  getExpiresHours(): number {
    return this.expiresHours;
  }

  async createInvitation(
    tx: Prisma.TransactionClient,
    userId: string,
    createdById: string,
  ): Promise<CreatedInvitation> {
    const rawToken = generateSecureToken(32);
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + this.expiresHours * 60 * 60 * 1000);

    const invitation = await tx.invitation.create({
      data: {
        userId,
        tokenHash,
        expiresAt,
        createdById,
      },
    });

    return {
      invitation,
      rawToken,
      expiresInHours: this.expiresHours,
    };
  }

  async invalidatePendingInvitations(tx: Prisma.TransactionClient, userId: string): Promise<void> {
    await tx.invitation.updateMany({
      where: {
        userId,
        usedAt: null,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  async validateRawToken(rawToken: string, tx?: Prisma.TransactionClient) {
    const client = tx ?? this.prisma;
    const tokenHash = hashToken(rawToken);

    const invitation = await client.invitation.findUnique({
      where: { tokenHash },
      include: { user: true },
    });

    if (!invitation || invitation.usedAt !== null || invitation.revokedAt !== null) {
      throw new BadRequestException('Invalid or already-used invitation token.');
    }

    if (invitation.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('Invitation token has expired.');
    }

    return invitation;
  }
}
