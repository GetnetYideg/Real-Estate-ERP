import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { LeaseReminderType, LeaseStatus, Prisma, Role, UserStatus } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  addDays,
  diffDays,
  formatCalendarDate,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from '../units/units.service';
import { assertLeaseTransition, OCCUPYING_LEASE_STATUSES } from './lease-transitions';

export interface DailyLifecycleSummary {
  runDate: string;
  movedToExpiring: number;
  movedToExpired: number;
  remindersSent: number;
}

@Injectable()
export class LeaseLifecycleService {
  private readonly logger = new Logger(LeaseLifecycleService.name);
  private readonly timezone: string;
  private readonly nodeEnv: string;
  private readonly enableManualJobs: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly unitsService: UnitsService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
    this.enableManualJobs = app?.enableManualJobs ?? this.nodeEnv !== 'production';
  }

  @Cron('0 1 * * *', {
    name: 'lease-daily-lifecycle',
    timeZone: process.env.APP_TIMEZONE || 'UTC',
  })
  async handleDailyCron(): Promise<void> {
    if (this.nodeEnv === 'test') {
      return;
    }
    await this.runDaily();
  }

  async runManual(dateInput?: string): Promise<DailyLifecycleSummary> {
    if (!this.enableManualJobs) {
      throw new ForbiddenException('Manual lifecycle job triggering is disabled.');
    }
    return this.runDaily(dateInput);
  }

  /**
   * Idempotent daily lease lifecycle processor.
   * Accepts an explicit calendar date so tests and manual demo triggers are deterministic.
   */
  async runDaily(todayInput?: string | Date): Promise<DailyLifecycleSummary> {
    const today = todayInput ? parseCalendarDate(todayInput) : getTodayCalendarDate(this.timezone);
    const runDate = formatCalendarDate(today);
    const expiryWindowEnd = addDays(today, 60);

    let movedToExpiring = 0;
    let movedToExpired = 0;
    let remindersSent = 0;

    // 1. Move ACTIVE/EXPIRING leases whose endDate has passed -> EXPIRED (and safely vacate unit).
    const toExpire = await this.prisma.lease.findMany({
      where: {
        status: { in: [...OCCUPYING_LEASE_STATUSES] },
        endDate: { lt: today },
      },
      select: { id: true, unitId: true, status: true, endDate: true },
    });

    for (const candidate of toExpire) {
      const expired = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "units" WHERE id = ${candidate.unitId} FOR UPDATE`;

        const current = await tx.lease.findUnique({
          where: { id: candidate.id },
          select: { id: true, unitId: true, status: true, endDate: true },
        });

        if (!current || !OCCUPYING_LEASE_STATUSES.includes(current.status)) {
          return false;
        }
        if (current.endDate.getTime() >= today.getTime()) {
          return false;
        }

        assertLeaseTransition(current.status, LeaseStatus.EXPIRED);

        await tx.lease.update({
          where: { id: current.id },
          data: { status: LeaseStatus.EXPIRED },
        });

        const remainingOccupying = await tx.lease.count({
          where: {
            unitId: current.unitId,
            id: { not: current.id },
            status: { in: [...OCCUPYING_LEASE_STATUSES] },
          },
        });

        if (remainingOccupying === 0) {
          await this.unitsService.setOccupancyStatus(tx, current.unitId, false, null);
        }

        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.LEASE_EXPIRED,
            entity: 'Lease',
            entityId: current.id,
            before: { status: current.status },
            after: {
              status: LeaseStatus.EXPIRED,
              triggeredBy: 'system',
              runDate,
              unitVacated: remainingOccupying === 0,
            },
          },
          tx,
        );

        return true;
      });

      if (expired) {
        movedToExpired += 1;
      }
    }

    // 2. Move ACTIVE leases ending within 60 days -> EXPIRING.
    const toMarkExpiring = await this.prisma.lease.findMany({
      where: {
        status: LeaseStatus.ACTIVE,
        endDate: { gte: today, lte: expiryWindowEnd },
      },
      select: { id: true, status: true, endDate: true },
    });

    for (const candidate of toMarkExpiring) {
      const changed = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.lease.updateMany({
          where: { id: candidate.id, status: LeaseStatus.ACTIVE },
          data: { status: LeaseStatus.EXPIRING },
        });
        if (updated.count !== 1) {
          return false;
        }

        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.LEASE_EXPIRING,
            entity: 'Lease',
            entityId: candidate.id,
            before: { status: LeaseStatus.ACTIVE },
            after: {
              status: LeaseStatus.EXPIRING,
              triggeredBy: 'system',
              runDate,
              endDate: formatCalendarDate(candidate.endDate),
            },
          },
          tx,
        );
        return true;
      });

      if (changed) {
        movedToExpiring += 1;
      }
    }

    // 3. Send 60-day and 30-day renewal reminders once each (deduplicated via LeaseReminder unique index).
    const expiringLeases = await this.prisma.lease.findMany({
      where: {
        status: LeaseStatus.EXPIRING,
        endDate: { gte: today, lte: expiryWindowEnd },
      },
      include: {
        unit: { include: { property: true } },
        tenant: { include: { user: { select: { email: true } } } },
        reminders: { select: { type: true } },
      },
    });

    const managers =
      expiringLeases.length > 0
        ? await this.prisma.user.findMany({
            where: { role: Role.PROPERTY_MANAGER, status: UserStatus.ACTIVE },
            select: { email: true, staffProfile: { select: { name: true } } },
          })
        : [];

    for (const lease of expiringLeases) {
      const daysRemaining = diffDays(today, lease.endDate);
      const reminderType =
        daysRemaining <= 30 ? LeaseReminderType.EXPIRY_30 : LeaseReminderType.EXPIRY_60;

      if (lease.reminders.some((r) => r.type === reminderType)) {
        continue;
      }

      const claimed = await this.claimReminder(lease.id, reminderType, runDate, daysRemaining);
      if (!claimed) {
        continue;
      }

      const endDateStr = formatCalendarDate(lease.endDate);
      await this.mailService.sendLeaseReminderEmail({
        to: lease.tenant.user.email,
        recipientName: lease.tenant.name,
        propertyName: lease.unit.property.name,
        unitNumber: lease.unit.unitNumber,
        endDate: endDateStr,
        daysRemaining,
      });

      for (const manager of managers) {
        await this.mailService.sendLeaseReminderEmail({
          to: manager.email,
          recipientName: manager.staffProfile?.name ?? 'Property Manager',
          propertyName: lease.unit.property.name,
          unitNumber: lease.unit.unitNumber,
          endDate: endDateStr,
          daysRemaining,
        });
      }

      remindersSent += 1;
    }

    this.logger.log(
      `Daily lease job (${runDate}, tz=${this.timezone}): movedToExpiring=${movedToExpiring}, movedToExpired=${movedToExpired}, remindersSent=${remindersSent}`,
    );

    return { runDate, movedToExpiring, movedToExpired, remindersSent };
  }

  private async claimReminder(
    leaseId: string,
    type: LeaseReminderType,
    runDate: string,
    daysRemaining: number,
  ): Promise<boolean> {
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.leaseReminder.create({
          data: {
            leaseId,
            type,
          },
        });

        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.LEASE_REMINDER_SENT,
            entity: 'Lease',
            entityId: leaseId,
            after: {
              triggeredBy: 'system',
              runDate,
              reminderType: type,
              daysRemaining,
            },
          },
          tx,
        );
      });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return false;
      }
      throw error;
    }
  }
}
