import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Role, UserStatus, WorkOrderStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import { roundHalfUpRatio } from '../common/utils/money.util';
import { InvitationsService } from '../invitations/invitations.service';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateVendorDto } from './dto/create-vendor.dto';
import { ListVendorsQueryDto } from './dto/list-vendors-query.dto';
import { InviteVendorDto, UpdateVendorDto } from './dto/update-vendor.dto';

export const VENDOR_SELECT = {
  id: true,
  userId: true,
  name: true,
  companyName: true,
  contactName: true,
  phone: true,
  email: true,
  category: true,
  serviceAreas: true,
  hourlyRate: true,
  isActive: true,
  averageRating: true,
  ratingCount: true,
  notes: true,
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
} satisfies Prisma.VendorSelect;

export type VendorView = Prisma.VendorGetPayload<{ select: typeof VENDOR_SELECT }>;

const OPEN_WORK_ORDER_STATUSES: WorkOrderStatus[] = [
  WorkOrderStatus.OPEN,
  WorkOrderStatus.ASSIGNED,
  WorkOrderStatus.IN_PROGRESS,
];

@Injectable()
export class VendorsService {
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
    dto: CreateVendorDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ vendor: VendorView; invitationExpiresAt: Date | null; emailSent: boolean }> {
    const inviteToPortal = dto.inviteToPortal === true;
    const email = dto.email?.trim().toLowerCase() ?? null;

    if (inviteToPortal && !email) {
      throw new BadRequestException('email is required when inviteToPortal is true.');
    }

    if (inviteToPortal && email) {
      const existingUser = await this.prisma.user.findUnique({ where: { email } });
      if (existingUser) {
        throw new ConflictException('A user with this email already exists.');
      }
    }

    let createdInvite: { rawToken: string; expiresAt: Date; expiresInHours: number } | null = null;
    let vendor: VendorView;

    try {
      const txResult = await this.prisma.$transaction(async (tx) => {
        let userId: string | null = null;
        let invite: { rawToken: string; expiresAt: Date; expiresInHours: number } | null = null;

        if (inviteToPortal && email) {
          const user = await tx.user.create({
            data: {
              email,
              passwordHash: null,
              role: Role.VENDOR,
              status: UserStatus.PENDING,
              createdById: requester.id,
            },
            select: { id: true },
          });
          userId = user.id;

          const created = await this.invitationsService.createInvitation(tx, user.id, requester.id);
          invite = {
            rawToken: created.rawToken,
            expiresAt: created.invitation.expiresAt,
            expiresInHours: created.expiresInHours,
          };
        }

        const createdVendor = await tx.vendor.create({
          data: {
            userId,
            name: dto.name,
            companyName: dto.companyName ?? null,
            contactName: dto.contactName ?? null,
            phone: dto.phone ?? null,
            email,
            category: dto.category,
            serviceAreas: dto.serviceAreas ?? [],
            hourlyRate: dto.hourlyRate ?? null,
            isActive: true,
            notes: dto.notes ?? null,
          },
          select: VENDOR_SELECT,
        });

        await this.auditService.log(
          {
            userId: requester.id,
            action: AuditAction.VENDOR_CREATED,
            entity: 'Vendor',
            entityId: createdVendor.id,
            after: {
              name: createdVendor.name,
              category: createdVendor.category,
              hasPortalLogin: Boolean(userId),
            },
            ipAddress: meta.ipAddress,
            userAgent: meta.userAgent,
          },
          tx,
        );

        return { vendor: createdVendor, invite };
      });

      vendor = txResult.vendor;
      createdInvite = txResult.invite;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('A user with this email already exists.');
      }
      throw error;
    }

    let emailSent = false;
    if (createdInvite && email) {
      const activationUrl = `${this.appUrl}/activate?token=${createdInvite.rawToken}`;
      emailSent = await this.mailService.sendInvitationEmail({
        to: email,
        name: vendor.contactName ?? vendor.name,
        activationUrl,
        expiresInHours: createdInvite.expiresInHours,
      });
    }

    return {
      vendor,
      invitationExpiresAt: createdInvite?.expiresAt ?? null,
      emailSent,
    };
  }

  async inviteToPortal(
    vendorId: string,
    dto: InviteVendorDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ vendor: VendorView; invitationExpiresAt: Date; emailSent: boolean }> {
    const existingVendor = await this.prisma.vendor.findFirst({
      where: { id: vendorId, deletedAt: null },
      select: VENDOR_SELECT,
    });
    if (!existingVendor) {
      throw new NotFoundException('Vendor not found.');
    }
    if (existingVendor.userId) {
      throw new ConflictException('This vendor already has a portal user account.');
    }

    const email = (dto.email ?? existingVendor.email)?.trim().toLowerCase();
    if (!email) {
      throw new BadRequestException(
        'An email address is required to invite this vendor to the portal.',
      );
    }

    const existingUser = await this.prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      throw new ConflictException('A user with this email already exists.');
    }

    const txResult = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          passwordHash: null,
          role: Role.VENDOR,
          status: UserStatus.PENDING,
          createdById: requester.id,
        },
        select: { id: true },
      });

      const updatedVendor = await tx.vendor.update({
        where: { id: existingVendor.id },
        data: { userId: user.id, email },
        select: VENDOR_SELECT,
      });

      const invite = await this.invitationsService.createInvitation(tx, user.id, requester.id);

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.VENDOR_INVITED,
          entity: 'Vendor',
          entityId: updatedVendor.id,
          after: { userId: user.id },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return { vendor: updatedVendor, invite };
    });

    const activationUrl = `${this.appUrl}/activate?token=${txResult.invite.rawToken}`;
    const emailSent = await this.mailService.sendInvitationEmail({
      to: email,
      name: txResult.vendor.contactName ?? txResult.vendor.name,
      activationUrl,
      expiresInHours: txResult.invite.expiresInHours,
    });

    return {
      vendor: txResult.vendor,
      invitationExpiresAt: txResult.invite.invitation.expiresAt,
      emailSent,
    };
  }

  async findAll(query: ListVendorsQueryDto): Promise<PaginatedResponse<VendorView>> {
    const where: Prisma.VendorWhereInput = { deletedAt: null };

    if (query.category) where.category = query.category;
    if (query.isActive !== undefined) where.isActive = query.isActive;
    if (query.minRating !== undefined) {
      where.averageRating = { gte: query.minRating };
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { companyName: { contains: q, mode: 'insensitive' } },
        { contactName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { phone: { contains: q, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: Prisma.VendorOrderByWithRelationInput = { [query.sortBy]: query.sortOrder };

    const [data, total] = await Promise.all([
      this.prisma.vendor.findMany({
        where,
        select: VENDOR_SELECT,
        orderBy,
        skip,
        take: query.limit,
      }),
      this.prisma.vendor.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  async findOne(id: string, requester: AuthenticatedUser): Promise<VendorView> {
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, deletedAt: null },
      select: VENDOR_SELECT,
    });
    if (!vendor) {
      throw new NotFoundException('Vendor not found.');
    }

    if (requester.role === Role.VENDOR && vendor.userId !== requester.id) {
      throw new ForbiddenException('You do not have permission to access this vendor profile.');
    }

    return vendor;
  }

  async update(
    id: string,
    dto: UpdateVendorDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<VendorView> {
    const existing = await this.prisma.vendor.findFirst({
      where: { id, deletedAt: null },
      select: VENDOR_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('Vendor not found.');
    }

    if (requester.role === Role.VENDOR) {
      if (existing.userId !== requester.id) {
        throw new ForbiddenException('You do not have permission to update this vendor profile.');
      }
      if (
        dto.name !== undefined ||
        dto.companyName !== undefined ||
        dto.category !== undefined ||
        dto.hourlyRate !== undefined ||
        dto.isActive !== undefined ||
        dto.notes !== undefined
      ) {
        throw new ForbiddenException(
          'Vendors may only update their own contact fields (contactName, phone, email, serviceAreas).',
        );
      }
    }

    const updateData: Prisma.VendorUpdateInput = {};
    if (dto.name !== undefined) updateData.name = dto.name;
    if (dto.companyName !== undefined) updateData.companyName = dto.companyName;
    if (dto.contactName !== undefined) updateData.contactName = dto.contactName;
    if (dto.phone !== undefined) updateData.phone = dto.phone;
    if (dto.email !== undefined) updateData.email = dto.email;
    if (dto.category !== undefined) updateData.category = dto.category;
    if (dto.serviceAreas !== undefined) updateData.serviceAreas = dto.serviceAreas;
    if (dto.hourlyRate !== undefined) updateData.hourlyRate = dto.hourlyRate;
    if (dto.isActive !== undefined) updateData.isActive = dto.isActive;
    if (dto.notes !== undefined) updateData.notes = dto.notes;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.vendor.update({
        where: { id: existing.id },
        data: updateData,
        select: VENDOR_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.VENDOR_UPDATED,
          entity: 'Vendor',
          entityId: updated.id,
          before: {
            name: existing.name,
            category: existing.category,
            isActive: existing.isActive,
          },
          after: {
            name: updated.name,
            category: updated.category,
            isActive: updated.isActive,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return updated;
    });
  }

  async softDelete(
    id: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<{ message: string }> {
    const existing = await this.prisma.vendor.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!existing) {
      throw new NotFoundException('Vendor not found.');
    }

    const openJobs = await this.prisma.workOrder.count({
      where: {
        vendorId: existing.id,
        status: { in: OPEN_WORK_ORDER_STATUSES },
      },
    });
    if (openJobs > 0) {
      throw new ConflictException(
        `Cannot delete vendor with ${openJobs} open work order(s). Reassign or close them first.`,
      );
    }

    await this.prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.vendor.update({
        where: { id: existing.id },
        data: { deletedAt: now, isActive: false },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.VENDOR_DELETED,
          entity: 'Vendor',
          entityId: existing.id,
          before: { name: existing.name, deletedAt: null },
          after: { name: existing.name, deletedAt: now.toISOString() },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );
    });

    return { message: 'Vendor deleted successfully.' };
  }

  async getPerformance(id: string) {
    const vendor = await this.prisma.vendor.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true, averageRating: true, ratingCount: true },
    });
    if (!vendor) {
      throw new NotFoundException('Vendor not found.');
    }

    const workOrders = await this.prisma.workOrder.findMany({
      where: { vendorId: vendor.id },
      select: {
        status: true,
        assignedAt: true,
        completedAt: true,
        actualCost: true,
      },
    });

    const jobsByStatus: Record<WorkOrderStatus, number> = {
      OPEN: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      COMPLETED: 0,
      CLOSED: 0,
      CANCELLED: 0,
    };

    let completedCount = 0;
    let totalDurationHours = 0;
    let durationCount = 0;
    let totalCost = 0;
    let costCount = 0;

    for (const wo of workOrders) {
      jobsByStatus[wo.status] += 1;
      if (wo.status === WorkOrderStatus.COMPLETED || wo.status === WorkOrderStatus.CLOSED) {
        completedCount += 1;
        if (wo.assignedAt && wo.completedAt) {
          const hrs = (wo.completedAt.getTime() - wo.assignedAt.getTime()) / 3_600_000;
          if (hrs >= 0) {
            totalDurationHours += hrs;
            durationCount += 1;
          }
        }
        if (wo.actualCost !== null) {
          totalCost += wo.actualCost;
          costCount += 1;
        }
      }
    }

    return {
      vendorId: vendor.id,
      vendorName: vendor.name,
      jobsCompleted: completedCount,
      averageCompletionHours:
        durationCount === 0 ? null : Math.round((totalDurationHours / durationCount) * 100) / 100,
      averageCost: costCount === 0 ? null : roundHalfUpRatio(totalCost, 1, costCount),
      averageRating: vendor.averageRating ? Number(vendor.averageRating) : null,
      ratingCount: vendor.ratingCount,
      jobsByStatus,
    };
  }
}
