import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MaintenanceCategory, Prisma, Role, UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { AuditAction } from '../audit/audit.actions';
import { InvitationsService } from '../invitations/invitations.service';
import { canInviteRole } from '../invitations/role-policy';
import { MailService } from '../mail/mail.service';
import { buildPaginatedResponse, PaginatedResponse } from '../common/dto/pagination.dto';
import { AuthenticatedUser, RequestMeta } from '../common/types/auth.types';
import { InviteUserDto } from './dto/invite-user.dto';
import { UpdateUserStatusDto } from './dto/update-user-status.dto';

export interface UserSummaryResponse {
  id: string;
  email: string;
  role: Role;
  status: UserStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface InviteResult {
  user: UserSummaryResponse;
  invitationExpiresAt: Date;
  emailSent: boolean;
}

@Injectable()
export class UsersService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly invitationsService: InvitationsService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {
    this.appUrl = this.configService.get<string>('appUrl') ?? 'http://localhost:5173';
  }

  async inviteUser(
    dto: InviteUserDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<InviteResult> {
    if (!canInviteRole(requester.role, dto.role)) {
      await this.auditService.log({
        userId: requester.id,
        action: AuditAction.INVITATION_FORBIDDEN,
        entity: 'User',
        after: {
          attemptedEmail: dto.email,
          attemptedRole: dto.role,
          requesterRole: requester.role,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ForbiddenException(
        `Role ${requester.role} is not permitted to invite role ${dto.role}.`,
      );
    }

    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('A user with this email already exists.');
    }

    let result: {
      user: UserSummaryResponse;
      rawToken: string;
      expiresAt: Date;
      expiresInHours: number;
    };

    try {
      result = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email,
            passwordHash: null,
            role: dto.role,
            status: UserStatus.PENDING,
            createdById: requester.id,
          },
          select: {
            id: true,
            email: true,
            role: true,
            status: true,
            createdAt: true,
            updatedAt: true,
          },
        });

        await this.createRoleProfile(tx, user.id, dto, email);

        const createdInvitation = await this.invitationsService.createInvitation(
          tx,
          user.id,
          requester.id,
        );

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.USER_INVITED,
            entity: 'User',
            entityId: user.id,
            after: {
              email: user.email,
              role: user.role,
              status: user.status,
              invitationExpiresAt: createdInvitation.invitation.expiresAt.toISOString(),
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return {
          user,
          rawToken: createdInvitation.rawToken,
          expiresAt: createdInvitation.invitation.expiresAt,
          expiresInHours: createdInvitation.expiresInHours,
        };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A user with this email already exists.');
      }
      throw error;
    }

    const activationUrl = `${this.appUrl}/activate?token=${encodeURIComponent(result.rawToken)}`;
    const emailSent = await this.mailService.sendInvitationEmail({
      to: result.user.email,
      name: dto.name,
      activationUrl,
      expiresInHours: result.expiresInHours,
    });

    return {
      user: result.user,
      invitationExpiresAt: result.expiresAt,
      emailSent,
    };
  }

  async resendInvitation(
    targetUserId: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<InviteResult> {
    const target = await this.prisma.user.findUnique({
      where: { id: targetUserId },
      include: {
        ownerProfile: true,
        tenantProfile: true,
        vendorProfile: true,
        staffProfile: true,
      },
    });

    if (!target) {
      throw new NotFoundException('User not found.');
    }

    if (!canInviteRole(requester.role, target.role)) {
      await this.auditService.log({
        userId: requester.id,
        action: AuditAction.INVITATION_FORBIDDEN,
        entity: 'User',
        entityId: target.id,
        after: {
          action: 'resend_invitation',
          targetRole: target.role,
          requesterRole: requester.role,
        },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      });
      throw new ForbiddenException(
        `Role ${requester.role} is not permitted to resend invitations for role ${target.role}.`,
      );
    }

    if (target.status !== UserStatus.PENDING && target.status !== UserStatus.EXPIRED) {
      throw new ConflictException(
        `Cannot resend invitation for a user with status ${target.status}.`,
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      await this.invitationsService.invalidatePendingInvitations(tx, target.id);

      const updatedUser = await tx.user.update({
        where: { id: target.id },
        data: { status: UserStatus.PENDING },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const createdInvitation = await this.invitationsService.createInvitation(
        tx,
        target.id,
        requester.id,
      );

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.INVITATION_RESENT,
          entity: 'User',
          entityId: target.id,
          before: { status: target.status },
          after: {
            status: updatedUser.status,
            invitationExpiresAt: createdInvitation.invitation.expiresAt.toISOString(),
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return {
        user: updatedUser,
        rawToken: createdInvitation.rawToken,
        expiresAt: createdInvitation.invitation.expiresAt,
        expiresInHours: createdInvitation.expiresInHours,
      };
    });

    const displayName =
      target.ownerProfile?.name ??
      target.tenantProfile?.name ??
      target.vendorProfile?.name ??
      target.staffProfile?.name ??
      target.email;

    const activationUrl = `${this.appUrl}/activate?token=${encodeURIComponent(result.rawToken)}`;
    const emailSent = await this.mailService.sendInvitationEmail({
      to: result.user.email,
      name: displayName,
      activationUrl,
      expiresInHours: result.expiresInHours,
    });

    return {
      user: result.user,
      invitationExpiresAt: result.expiresAt,
      emailSent,
    };
  }

  async updateUserStatus(
    targetUserId: string,
    dto: UpdateUserStatusDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<UserSummaryResponse> {
    if (requester.id === targetUserId && dto.status === UserStatus.DISABLED) {
      throw new BadRequestException('Administrators cannot disable their own account.');
    }

    const target = await this.prisma.user.findUnique({ where: { id: targetUserId } });
    if (!target) {
      throw new NotFoundException('User not found.');
    }

    if (dto.status === UserStatus.ACTIVE && !target.passwordHash) {
      throw new ConflictException(
        'Cannot activate a user who has not completed invitation setup. Use resend-invitation instead.',
      );
    }

    if (dto.status === UserStatus.DISABLED && target.role === Role.OWNER) {
      const activeProperties = await this.prisma.property.count({
        where: {
          owner: { userId: target.id, deletedAt: null },
          isActive: true,
          deletedAt: null,
        },
      });
      if (activeProperties > 0) {
        throw new ConflictException(
          'Cannot disable an owner account that still has active properties.',
        );
      }
    }

    if (target.status === dto.status) {
      return {
        id: target.id,
        email: target.email,
        role: target.role,
        status: target.status,
        createdAt: target.createdAt,
        updatedAt: target.updatedAt,
      };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: target.id },
        data: { status: dto.status },
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      if (dto.status === UserStatus.DISABLED) {
        await tx.refreshToken.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }

      await this.auditService.log(
        {
          userId: requester.id,
          action:
            dto.status === UserStatus.DISABLED
              ? AuditAction.USER_DISABLED
              : AuditAction.USER_ENABLED,
          entity: 'User',
          entityId: target.id,
          before: { status: target.status },
          after: {
            status: dto.status,
            allSessionsRevoked: dto.status === UserStatus.DISABLED,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return user;
    });

    return updated;
  }

  async findAll(query: {
    page: number;
    limit: number;
    role?: Role;
    status?: UserStatus;
    search?: string;
  }): Promise<PaginatedResponse<unknown>> {
    const where: Prisma.UserWhereInput = {};
    if (query.role) where.role = query.role;
    if (query.status) where.status = query.status;
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { staffProfile: { name: { contains: q, mode: 'insensitive' } } },
        { ownerProfile: { name: { contains: q, mode: 'insensitive' } } },
        { tenantProfile: { name: { contains: q, mode: 'insensitive' } } },
        { vendorProfile: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          email: true,
          role: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          staffProfile: { select: { id: true, name: true, jobTitle: true } },
          ownerProfile: { select: { id: true, name: true } },
          tenantProfile: { select: { id: true, name: true } },
          vendorProfile: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  private async createRoleProfile(
    tx: Prisma.TransactionClient,
    userId: string,
    dto: InviteUserDto,
    email: string,
  ): Promise<void> {
    switch (dto.role) {
      case Role.OWNER:
        await tx.owner.create({
          data: {
            userId,
            name: dto.name,
            phone: dto.phone ?? null,
            bankDetails: (dto.bankDetails as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
          },
        });
        break;
      case Role.TENANT:
        await tx.tenant.create({
          data: {
            userId,
            name: dto.name,
            phone: dto.phone ?? null,
            nationalId: dto.nationalId ?? null,
            emergencyContact: dto.emergencyContact ?? null,
          },
        });
        break;
      case Role.VENDOR: {
        const normalizedCategory = dto.category?.trim().toUpperCase();
        const validCategory =
          normalizedCategory &&
          Object.values(MaintenanceCategory).includes(normalizedCategory as MaintenanceCategory)
            ? (normalizedCategory as MaintenanceCategory)
            : MaintenanceCategory.GENERAL;
        await tx.vendor.create({
          data: {
            userId,
            name: dto.name,
            phone: dto.phone ?? null,
            email,
            category: validCategory,
          },
        });
        break;
      }
      case Role.ADMIN:
      case Role.PROPERTY_MANAGER:
      case Role.ACCOUNTANT:
        await tx.staffProfile.create({
          data: {
            userId,
            name: dto.name,
            phone: dto.phone ?? null,
            jobTitle: dto.jobTitle ?? null,
          },
        });
        break;
      case Role.APPLICANT:
        // No dedicated profile table in Phase 1.
        break;
    }
  }
}
