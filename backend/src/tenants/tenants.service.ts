import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role, ScreeningStatus, UserStatus } from '@prisma/client';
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
import { CreateTenantDto } from './dto/create-tenant.dto';
import { ListTenantsQueryDto } from './dto/list-tenants-query.dto';
import { UpdateTenantDto } from './dto/update-tenant.dto';

const LEASE_HISTORY_SELECT = {
  id: true,
  startDate: true,
  endDate: true,
  rentAmount: true,
  depositAmount: true,
  currency: true,
  status: true,
  unit: {
    select: {
      id: true,
      unitNumber: true,
      property: {
        select: {
          id: true,
          name: true,
          city: true,
        },
      },
    },
  },
} satisfies Prisma.LeaseSelect;

export type TenantLeaseSummary = Prisma.LeaseGetPayload<{ select: typeof LEASE_HISTORY_SELECT }>;

const TENANT_SELECT = {
  id: true,
  userId: true,
  name: true,
  phone: true,
  nationalId: true,
  emergencyContact: true,
  screeningStatus: true,
  screeningNotes: true,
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
  leases: {
    select: LEASE_HISTORY_SELECT,
    orderBy: { startDate: 'desc' },
  },
} satisfies Prisma.TenantSelect;

type RawTenantView = Prisma.TenantGetPayload<{ select: typeof TENANT_SELECT }>;

export interface TenantView extends Omit<RawTenantView, 'leases'> {
  leaseHistory: TenantLeaseSummary[];
}

export interface CreateTenantResult {
  tenant: TenantView;
  invitationExpiresAt: Date;
  emailSent: boolean;
}

@Injectable()
export class TenantsService {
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
    dto: CreateTenantDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<CreateTenantResult> {
    const email = dto.email.trim().toLowerCase();
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ConflictException('A user with this email already exists.');
    }

    let result: {
      tenant: RawTenantView;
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
            role: Role.TENANT,
            status: UserStatus.PENDING,
            createdById: requester.id,
          },
          select: { id: true, email: true, role: true, status: true },
        });

        const tenant = await tx.tenant.create({
          data: {
            userId: user.id,
            name: dto.name,
            phone: dto.phone ?? null,
            nationalId: dto.nationalId ?? null,
            emergencyContact: dto.emergencyContact ?? null,
            screeningStatus: dto.screeningStatus ?? ScreeningStatus.PENDING,
            screeningNotes: dto.screeningNotes ?? null,
            isActive: true,
          },
          select: TENANT_SELECT,
        });

        const createdInvitation = await this.invitationsService.createInvitation(
          tx,
          user.id,
          requester.id,
        );

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.TENANT_CREATED,
            entity: 'Tenant',
            entityId: tenant.id,
            after: {
              tenantId: tenant.id,
              userId: user.id,
              screeningStatus: tenant.screeningStatus,
              isActive: tenant.isActive,
              invitationExpiresAt: createdInvitation.invitation.expiresAt.toISOString(),
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return {
          tenant,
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
      to: result.tenant.user.email,
      name: dto.name,
      activationUrl,
      expiresInHours: result.expiresInHours,
    });

    return {
      tenant: this.toTenantView(result.tenant),
      invitationExpiresAt: result.expiresAt,
      emailSent,
    };
  }

  async findAll(
    query: ListTenantsQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<TenantView>> {
    const where: Prisma.TenantWhereInput = {
      deletedAt: null,
    };

    if (requester.role === Role.TENANT) {
      where.userId = requester.id;
    }

    if (query.screeningStatus) {
      where.screeningStatus = query.screeningStatus;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { phone: { contains: query.search, mode: 'insensitive' } },
        { user: { email: { contains: query.search, mode: 'insensitive' } } },
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [rows, total] = await Promise.all([
      this.prisma.tenant.findMany({
        where,
        select: TENANT_SELECT,
        orderBy: { createdAt: 'desc' },
        skip,
        take: query.limit,
      }),
      this.prisma.tenant.count({ where }),
    ]);

    return buildPaginatedResponse(
      rows.map((row) => this.toTenantView(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findOne(id: string, requester: AuthenticatedUser): Promise<TenantView> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { id, deletedAt: null },
      select: TENANT_SELECT,
    });

    if (!tenant) {
      throw new NotFoundException('Tenant not found.');
    }

    if (requester.role === Role.TENANT && tenant.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to access this tenant profile.');
    }

    return this.toTenantView(tenant);
  }

  async findMyLeases(requester: AuthenticatedUser): Promise<TenantLeaseSummary[]> {
    const tenant = await this.prisma.tenant.findFirst({
      where: { userId: requester.id, deletedAt: null },
      select: { id: true },
    });

    if (!tenant) {
      throw new NotFoundException('Tenant profile not found.');
    }

    return this.prisma.lease.findMany({
      where: { tenantId: tenant.id },
      select: LEASE_HISTORY_SELECT,
      orderBy: { startDate: 'desc' },
    });
  }

  async update(
    id: string,
    dto: UpdateTenantDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<TenantView> {
    const existing = await this.prisma.tenant.findFirst({
      where: { id, deletedAt: null },
      select: TENANT_SELECT,
    });

    if (!existing) {
      throw new NotFoundException('Tenant not found.');
    }

    if (requester.role === Role.TENANT) {
      if (existing.userId !== requester.id) {
        throw new ForbiddenException('You do not have permission to modify this tenant profile.');
      }
      const forbiddenFields = [
        dto.name !== undefined && 'name',
        dto.nationalId !== undefined && 'nationalId',
        dto.screeningStatus !== undefined && 'screeningStatus',
        dto.screeningNotes !== undefined && 'screeningNotes',
        dto.isActive !== undefined && 'isActive',
      ].filter(Boolean);

      if (forbiddenFields.length > 0) {
        throw new ForbiddenException(
          'Tenants can only update phone and emergencyContact on their own profile.',
        );
      }
    }

    const updateData: Prisma.TenantUpdateInput = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.phone !== undefined) updateData.phone = dto.phone;
    if (dto.nationalId !== undefined) updateData.nationalId = dto.nationalId;
    if (dto.emergencyContact !== undefined) updateData.emergencyContact = dto.emergencyContact;
    if (dto.screeningStatus !== undefined) updateData.screeningStatus = dto.screeningStatus;
    if (dto.screeningNotes !== undefined) updateData.screeningNotes = dto.screeningNotes;
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;

    const screeningChanged =
      dto.screeningStatus !== undefined && dto.screeningStatus !== existing.screeningStatus;

    const updated = await this.prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.update({
        where: { id: existing.id },
        data: updateData,
        select: TENANT_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: screeningChanged
            ? AuditAction.TENANT_SCREENING_CHANGED
            : AuditAction.TENANT_UPDATED,
          entity: 'Tenant',
          entityId: tenant.id,
          before: {
            screeningStatus: existing.screeningStatus,
            isActive: existing.isActive,
            hasPhone: existing.phone !== null,
            hasEmergencyContact: existing.emergencyContact !== null,
            hasNationalId: existing.nationalId !== null,
            hasScreeningNotes: existing.screeningNotes !== null,
          },
          after: {
            screeningStatus: tenant.screeningStatus,
            isActive: tenant.isActive,
            hasPhone: tenant.phone !== null,
            hasEmergencyContact: tenant.emergencyContact !== null,
            hasNationalId: tenant.nationalId !== null,
            hasScreeningNotes: tenant.screeningNotes !== null,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tenant;
    });

    return this.toTenantView(updated);
  }

  private toTenantView(tenant: RawTenantView): TenantView {
    const { leases, ...rest } = tenant;
    return {
      ...rest,
      leaseHistory: leases ?? [],
    };
  }
}
