import { Injectable } from '@nestjs/common';
import { DashboardSettings, Prisma } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateDashboardSettingsDto } from './dto/reports.dto';

export const DEFAULT_DASHBOARD_SETTINGS_ID = 'default';

@Injectable()
export class DashboardSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getSettings(): Promise<DashboardSettings> {
    return this.prisma.dashboardSettings.upsert({
      where: { id: DEFAULT_DASHBOARD_SETTINGS_ID },
      update: {},
      create: {
        id: DEFAULT_DASHBOARD_SETTINGS_ID,
        overdueDaysThreshold: 7,
        vacancyDaysThreshold: 30,
        defaultTrendMonths: 12,
        exportRowCap: 10_000,
      },
    });
  }

  async updateSettings(
    dto: UpdateDashboardSettingsDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<DashboardSettings> {
    const before = await this.getSettings();
    const data: Prisma.DashboardSettingsUpdateInput = {};
    if (dto.overdueDaysThreshold !== undefined)
      data.overdueDaysThreshold = dto.overdueDaysThreshold;
    if (dto.vacancyDaysThreshold !== undefined)
      data.vacancyDaysThreshold = dto.vacancyDaysThreshold;
    if (dto.defaultTrendMonths !== undefined) data.defaultTrendMonths = dto.defaultTrendMonths;
    if (dto.exportRowCap !== undefined) data.exportRowCap = dto.exportRowCap;

    return this.prisma.$transaction(async (tx) => {
      const after = await tx.dashboardSettings.update({
        where: { id: DEFAULT_DASHBOARD_SETTINGS_ID },
        data,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.DASHBOARD_SETTINGS_UPDATED,
          entity: 'DashboardSettings',
          entityId: after.id,
          before: {
            overdueDaysThreshold: before.overdueDaysThreshold,
            vacancyDaysThreshold: before.vacancyDaysThreshold,
            defaultTrendMonths: before.defaultTrendMonths,
            exportRowCap: before.exportRowCap,
          },
          after: {
            overdueDaysThreshold: after.overdueDaysThreshold,
            vacancyDaysThreshold: after.vacancyDaysThreshold,
            defaultTrendMonths: after.defaultTrendMonths,
            exportRowCap: after.exportRowCap,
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
