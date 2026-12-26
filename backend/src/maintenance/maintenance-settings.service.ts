import { Injectable } from '@nestjs/common';
import { MaintenanceSettings, Prisma } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateMaintenanceSettingsDto } from './dto/update-maintenance-settings.dto';

export const DEFAULT_MAINTENANCE_SETTINGS_ID = 'default';

@Injectable()
export class MaintenanceSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getSettings(): Promise<MaintenanceSettings> {
    return this.prisma.maintenanceSettings.upsert({
      where: { id: DEFAULT_MAINTENANCE_SETTINGS_ID },
      update: {},
      create: {
        id: DEFAULT_MAINTENANCE_SETTINGS_ID,
        ownerApprovalThreshold: 50000,
        slaEmergencyHours: 4,
        slaHighHours: 24,
        slaMediumHours: 72,
        slaLowHours: 168,
        unreviewedCompletionDays: 7,
        tenantChargeDueDays: 14,
      },
    });
  }

  async updateSettings(
    dto: UpdateMaintenanceSettingsDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<MaintenanceSettings> {
    const before = await this.getSettings();

    const data: Prisma.MaintenanceSettingsUpdateInput = {};
    if (dto.ownerApprovalThreshold !== undefined)
      data.ownerApprovalThreshold = dto.ownerApprovalThreshold;
    if (dto.slaEmergencyHours !== undefined) data.slaEmergencyHours = dto.slaEmergencyHours;
    if (dto.slaHighHours !== undefined) data.slaHighHours = dto.slaHighHours;
    if (dto.slaMediumHours !== undefined) data.slaMediumHours = dto.slaMediumHours;
    if (dto.slaLowHours !== undefined) data.slaLowHours = dto.slaLowHours;
    if (dto.unreviewedCompletionDays !== undefined)
      data.unreviewedCompletionDays = dto.unreviewedCompletionDays;
    if (dto.tenantChargeDueDays !== undefined) data.tenantChargeDueDays = dto.tenantChargeDueDays;

    return this.prisma.$transaction(async (tx) => {
      const after = await tx.maintenanceSettings.update({
        where: { id: DEFAULT_MAINTENANCE_SETTINGS_ID },
        data,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.MAINTENANCE_SETTINGS_UPDATED,
          entity: 'MaintenanceSettings',
          entityId: after.id,
          before: {
            ownerApprovalThreshold: before.ownerApprovalThreshold,
            slaEmergencyHours: before.slaEmergencyHours,
            slaHighHours: before.slaHighHours,
            slaMediumHours: before.slaMediumHours,
            slaLowHours: before.slaLowHours,
            unreviewedCompletionDays: before.unreviewedCompletionDays,
            tenantChargeDueDays: before.tenantChargeDueDays,
          },
          after: {
            ownerApprovalThreshold: after.ownerApprovalThreshold,
            slaEmergencyHours: after.slaEmergencyHours,
            slaHighHours: after.slaHighHours,
            slaMediumHours: after.slaMediumHours,
            slaLowHours: after.slaLowHours,
            unreviewedCompletionDays: after.unreviewedCompletionDays,
            tenantChargeDueDays: after.tenantChargeDueDays,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return after;
    });
  }
}
