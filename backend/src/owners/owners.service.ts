import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOwnerDto } from './dto/create-owner.dto';
import { ListOwnersQueryDto } from './dto/list-owners-query.dto';
import { UpdateOwnerDto } from './dto/update-owner.dto';

const OWNER_SELECT = {
  id: true,
  userId: true,
  name: true,
  phone: true,
  address: true,
  bankDetails: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  user: {
    select: {
      id: true,
      email: true,
      role: true,
      status: true,
    },
  },
} satisfies Prisma.OwnerSelect;

export type OwnerView = Prisma.OwnerGetPayload<{ select: typeof OWNER_SELECT }>;

export interface CreateOwnerResult {
  owner: OwnerView;
  invitationExpiresAt: Date;
  emailSent: boolean;
}

@Injectable()
export class OwnersService {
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

  async create(
    dto: CreateOwnerDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<CreateOwnerResult> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('A user with this email already exists.');
    }

    let result: {
      owner: OwnerView;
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
            role: Role.OWNER,
            status: UserStatus.PENDING,
            createdById: requester.id,
          },
          select: { id: true, email: true, role: true, status: true },
        });

        const owner = await tx.owner.create({
          data: {
            userId: user.id,
            name: dto.name,
            phone: dto.phone ?? null,
            address: dto.address ?? null,
            bankDetails: (dto.bankDetails as Prisma.InputJsonValue | undefined) ?? Prisma.JsonNull,
            isActive: true,
          },
          select: OWNER_SELECT,
        });

        const createdInvitation = await this.invitationsService.createInvitation(
          tx,
          user.id,
          requester.id,
        );

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.OWNER_CREATED,
            entity: 'Owner',
            entityId: owner.id,
            after: {
              ownerId: owner.id,
              userId: user.id,
              isActive: owner.isActive,
              hasBankDetails: dto.bankDetails !== undefined,
              invitationExpiresAt: createdInvitation.invitation.expiresAt.toISOString(),
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return {
          owner,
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
      to: result.owner.user.email,
      name: dto.name,
      activationUrl,
      expiresInHours: result.expiresInHours,
    });

    return {
      owner: result.owner,
      invitationExpiresAt: result.expiresAt,
      emailSent,
    };
  }

  async findAll(
    query: ListOwnersQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<OwnerView>> {
    const where: Prisma.OwnerWhereInput = {
      deletedAt: null,
    };

    if (requester.role === Role.OWNER) {
      where.userId = requester.id;
    }

    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search, mode: 'insensitive' } },
        { user: { email: { contains: query.search, mode: 'insensitive' } } },
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [data, total] = await Promise.all([
      this.prisma.owner.findMany({
        where,
        select: OWNER_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.owner.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async findOne(
    id: string,
    requester: AuthenticatedUser,
  ): Promise<OwnerView & { activePropertiesCount: number }> {
    const owner = await this.prisma.owner.findFirst({
      where: { id, deletedAt: null },
      select: OWNER_SELECT,
    });

    if (!owner) {
      throw new NotFoundException('Owner not found.');
    }

    if (requester.role === Role.OWNER && owner.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to access this owner profile.');
    }

    const activePropertiesCount = await this.prisma.property.count({
      where: {
        ownerId: owner.id,
        isActive: true,
        deletedAt: null,
      },
    });

    return { ...owner, activePropertiesCount };
  }

  async findMyLeases(requester: AuthenticatedUser) {
    const owner = await this.prisma.owner.findFirst({
      where: { userId: requester.id, deletedAt: null },
      select: { id: true },
    });

    if (!owner) {
      throw new NotFoundException('Owner profile not found.');
    }

    return this.prisma.lease.findMany({
      where: {
        unit: {
          property: {
            ownerId: owner.id,
            deletedAt: null,
          },
        },
      },
      select: {
        id: true,
        startDate: true,
        endDate: true,
        rentAmount: true,
        depositAmount: true,
        billingDay: true,
        currency: true,
        status: true,
        unit: {
          select: {
            id: true,
            unitNumber: true,
            property: {
              select: { id: true, name: true, city: true },
            },
          },
        },
        tenant: {
          select: {
            id: true,
            name: true,
            phone: true,
            user: { select: { email: true } },
          },
        },
      },
      orderBy: { startDate: 'desc' },
    });
  }

  async update(
    id: string,
    dto: UpdateOwnerDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<OwnerView> {
    const existing = await this.prisma.owner.findFirst({
      where: { id, deletedAt: null },
      select: OWNER_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Owner not found.');
    }

    if (requester.role === Role.OWNER) {
      if (existing.userId !== requester.id) {
        throw new ForbiddenException('You do not have permission to modify this owner profile.');
      }
      if (dto.isActive !== undefined) {
        throw new ForbiddenException('Owners cannot change their own active status.');
      }
    }

    const isDeactivating = dto.isActive === false && existing.isActive;
    if (isDeactivating) {
      const activeProperties = await this.prisma.property.count({
        where: {
          ownerId: existing.id,
          isActive: true,
          deletedAt: null,
        },
      });
      if (activeProperties > 0) {
        throw new ConflictException('Cannot deactivate an owner who still has active properties.');
      }
    }

    const updateData: Prisma.OwnerUpdateInput = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.phone !== undefined) updateData.phone = dto.phone;
    if (dto.address !== undefined) updateData.address = dto.address;
    if (dto.bankDetails !== undefined) {
      updateData.bankDetails =
        dto.bankDetails === null ? Prisma.JsonNull : (dto.bankDetails as Prisma.InputJsonValue);
    }
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;

    const statusChanged = dto.isActive !== undefined && dto.isActive !== existing.isActive;

    const updated = await this.prisma.$transaction(async (tx) => {
      const owner = await tx.owner.update({
        where: { id: existing.id },
        data: updateData,
        select: OWNER_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: statusChanged ? AuditAction.OWNER_STATUS_CHANGED : AuditAction.OWNER_UPDATED,
          entity: 'Owner',
          entityId: owner.id,
          before: {
            isActive: existing.isActive,
            hasPhone: existing.phone !== null,
            hasAddress: existing.address !== null,
            hasBankDetails: existing.bankDetails !== null,
          },
          after: {
            isActive: owner.isActive,
            hasPhone: owner.phone !== null,
            hasAddress: owner.address !== null,
            hasBankDetails: owner.bankDetails !== null,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return owner;
    });

    return updated;
  }
}
