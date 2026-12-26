import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import {
  Role,
  UserStatus,
  VendorQuoteStatus,
  WorkOrderEventType,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import {
  formatCalendarDate,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceSettingsService } from './maintenance-settings.service';

export interface MaintenanceMonitorSummary {
  runAt: string;
  slaEscalated: number;
  scheduleOverdueEscalated: number;
  quotesExpired: number;
  completionRemindersSent: number;
}

@Injectable()
export class MaintenanceMonitorService {
  private readonly logger = new Logger(MaintenanceMonitorService.name);
  private readonly timezone: string;
  private readonly nodeEnv: string;
  private readonly enableManualJobs: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: MaintenanceSettingsService,
    private readonly auditService: AuditService,
    private readonly mailService: MailService,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
    this.enableManualJobs = app?.enableManualJobs ?? this.nodeEnv !== 'production';
  }

  @Cron('0 4 * * *', {
    name: 'maintenance-daily-monitor',
    timeZone: process.env.APP_TIMEZONE || 'UTC',
  })
  async handleDailyCron(): Promise<void> {
    if (this.nodeEnv === 'test') {
      return;
    }
    await this.runDaily();
  }

  async runManual(nowInput?: string): Promise<MaintenanceMonitorSummary> {
    if (!this.enableManualJobs) {
      throw new ForbiddenException('Manual maintenance monitor triggering is disabled.');
    }
    return this.runDaily(nowInput);
  }

  /**
   * Idempotent SLA, quote-expiry, and unreviewed-completion monitor job.
   * Accepts an explicit `now` timestamp/date so tests are 100% deterministic.
   * Never modifies CLOSED or CANCELLED work orders.
   */
  async runDaily(nowInput?: string | Date): Promise<MaintenanceMonitorSummary> {
    const now = nowInput
      ? typeof nowInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nowInput)
        ? parseCalendarDate(nowInput)
        : new Date(nowInput)
      : new Date();

    const todayDate = getTodayCalendarDate(this.timezone, now);
    const settings = await this.settingsService.getSettings();

    const managers = await this.prisma.user.findMany({
      where: { role: Role.PROPERTY_MANAGER, status: UserStatus.ACTIVE },
      select: { email: true, staffProfile: { select: { name: true } } },
    });

    const slaHoursByPriority: Record<WorkOrderPriority, number> = {
      [WorkOrderPriority.EMERGENCY]: settings.slaEmergencyHours,
      [WorkOrderPriority.HIGH]: settings.slaHighHours,
      [WorkOrderPriority.MEDIUM]: settings.slaMediumHours,
      [WorkOrderPriority.LOW]: settings.slaLowHours,
    };

    let slaEscalated = 0;
    let scheduleOverdueEscalated = 0;
    let quotesExpired = 0;
    let completionRemindersSent = 0;

    // 1. OPEN work orders past assignment SLA (first assignment deadline)
    const openWorkOrders = await this.prisma.workOrder.findMany({
      where: {
        status: WorkOrderStatus.OPEN,
        slaEscalatedAt: null,
      },
      select: {
        id: true,
        workOrderNumber: true,
        title: true,
        priority: true,
        createdAt: true,
      },
    });

    for (const wo of openWorkOrders) {
      const slaHours = slaHoursByPriority[wo.priority];
      const elapsedHours = (now.getTime() - wo.createdAt.getTime()) / 3_600_000;
      if (elapsedHours <= slaHours) continue;

      await this.prisma.$transaction(async (tx) => {
        await tx.workOrder.update({
          where: { id: wo.id },
          data: { slaEscalatedAt: now },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: wo.id,
            type: WorkOrderEventType.SLA_ESCALATED,
            actorId: null,
            body: `Unassigned ${wo.priority} work order exceeded ${slaHours}h SLA.`,
            isInternal: true,
          },
        });
        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.WORK_ORDER_SLA_ESCALATED,
            entity: 'WorkOrder',
            entityId: wo.id,
            after: { kind: 'assignment_sla', priority: wo.priority, slaHours },
          },
          tx,
        );
      });

      for (const mgr of managers) {
        await this.mailService.sendWorkOrderEscalationEmail({
          to: mgr.email,
          recipientName: mgr.staffProfile?.name ?? 'Property Manager',
          workOrderNumber: wo.workOrderNumber,
          title: wo.title,
          reason: `Exceeded ${slaHours}h assignment SLA for ${wo.priority} priority.`,
        });
      }
      slaEscalated += 1;
    }

    // 2. ASSIGNED work orders whose scheduledFor passed without starting
    const missedSchedules = await this.prisma.workOrder.findMany({
      where: {
        status: WorkOrderStatus.ASSIGNED,
        scheduledFor: { lt: now },
        scheduleOverdueEscalatedAt: null,
      },
      select: {
        id: true,
        workOrderNumber: true,
        title: true,
        scheduledFor: true,
      },
    });

    for (const wo of missedSchedules) {
      await this.prisma.$transaction(async (tx) => {
        await tx.workOrder.update({
          where: { id: wo.id },
          data: { scheduleOverdueEscalatedAt: now },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: wo.id,
            type: WorkOrderEventType.SLA_ESCALATED,
            actorId: null,
            body: 'Scheduled start time passed without starting.',
            isInternal: true,
          },
        });
        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.WORK_ORDER_SLA_ESCALATED,
            entity: 'WorkOrder',
            entityId: wo.id,
            after: {
              kind: 'scheduled_overdue',
              scheduledFor: wo.scheduledFor?.toISOString() ?? null,
            },
          },
          tx,
        );
      });

      for (const mgr of managers) {
        await this.mailService.sendWorkOrderEscalationEmail({
          to: mgr.email,
          recipientName: mgr.staffProfile?.name ?? 'Property Manager',
          workOrderNumber: wo.workOrderNumber,
          title: wo.title,
          reason: `Scheduled time (${wo.scheduledFor?.toISOString()}) passed without moving to IN_PROGRESS.`,
        });
      }
      scheduleOverdueEscalated += 1;
    }

    // 3. Expire PENDING quotes whose validUntil < today (ignoring CLOSED/CANCELLED work orders)
    const expiredQuotes = await this.prisma.vendorQuote.findMany({
      where: {
        status: VendorQuoteStatus.PENDING,
        validUntil: { lt: todayDate },
        workOrder: {
          status: { notIn: [WorkOrderStatus.CLOSED, WorkOrderStatus.CANCELLED] },
        },
      },
      select: { id: true, workOrderId: true, validUntil: true },
    });

    for (const quote of expiredQuotes) {
      await this.prisma.$transaction(async (tx) => {
        await tx.vendorQuote.update({
          where: { id: quote.id },
          data: { status: VendorQuoteStatus.EXPIRED },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: quote.workOrderId,
            type: WorkOrderEventType.QUOTE_EXPIRED,
            actorId: null,
            body: `Quote expired (valid until ${formatCalendarDate(quote.validUntil)}).`,
            metadata: { quoteId: quote.id },
            isInternal: true,
          },
        });
        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.WORK_ORDER_QUOTE_EXPIRED,
            entity: 'VendorQuote',
            entityId: quote.id,
            after: { status: VendorQuoteStatus.EXPIRED, workOrderId: quote.workOrderId },
          },
          tx,
        );
      });
      quotesExpired += 1;
    }

    // 4. COMPLETED work orders unreviewed for more than unreviewedCompletionDays
    const reviewCutoff = new Date(now.getTime() - settings.unreviewedCompletionDays * 86_400_000);
    const unreviewed = await this.prisma.workOrder.findMany({
      where: {
        status: WorkOrderStatus.COMPLETED,
        completedAt: { lt: reviewCutoff },
        completionReminderSentAt: null,
      },
      select: { id: true, workOrderNumber: true, title: true },
    });

    for (const wo of unreviewed) {
      await this.prisma.$transaction(async (tx) => {
        await tx.workOrder.update({
          where: { id: wo.id },
          data: { completionReminderSentAt: now },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: wo.id,
            type: WorkOrderEventType.COMPLETION_REMINDER_SENT,
            actorId: null,
            body: `Completed work order unreviewed for over ${settings.unreviewedCompletionDays} day(s).`,
            isInternal: true,
          },
        });
        await this.auditService.log(
          {
            userId: null,
            action: AuditAction.WORK_ORDER_COMPLETION_REMINDER_SENT,
            entity: 'WorkOrder',
            entityId: wo.id,
            after: { unreviewedCompletionDays: settings.unreviewedCompletionDays },
          },
          tx,
        );
      });

      for (const mgr of managers) {
        await this.mailService.sendWorkOrderEscalationEmail({
          to: mgr.email,
          recipientName: mgr.staffProfile?.name ?? 'Property Manager',
          workOrderNumber: wo.workOrderNumber,
          title: wo.title,
          reason: `Completed over ${settings.unreviewedCompletionDays} day(s) ago and still awaiting review/closure.`,
        });
      }
      completionRemindersSent += 1;
    }

    const summary: MaintenanceMonitorSummary = {
      runAt: now.toISOString(),
      slaEscalated,
      scheduleOverdueEscalated,
      quotesExpired,
      completionRemindersSent,
    };

    this.logger.log(
      `Daily maintenance monitor (${summary.runAt}): slaEscalated=${slaEscalated}, scheduleOverdue=${scheduleOverdueEscalated}, quotesExpired=${quotesExpired}, reminders=${completionRemindersSent}`,
    );

    return summary;
  }
}
