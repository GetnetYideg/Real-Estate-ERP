import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { Cron } from '@nestjs/schedule';
import { NotificationType, Prisma } from '@prisma/client';
import { BillingEvent, InvoiceIssuedEvent, PaymentRecordedEvent } from '../billing/billing.events';
import { buildPaginatedResponse } from '../common';
import { parseCalendarDate } from '../common/utils/date.util';
import { MaintenanceEvent, WorkOrderCompletedEvent } from '../maintenance/maintenance.events';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly nodeEnv: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
  }

  async createSafe(params: {
    userId: string;
    type: NotificationType;
    title: string;
    body: string;
    entityType?: string;
    entityId?: string;
    eventKey?: string;
  }): Promise<void> {
    try {
      if (params.eventKey) {
        const existing = await this.prisma.notification.findUnique({
          where: { eventKey: params.eventKey },
          select: { id: true },
        });
        if (existing) return;
      }
      await this.prisma.notification.create({
        data: {
          userId: params.userId,
          type: params.type,
          title: params.title,
          body: params.body,
          entityType: params.entityType ?? null,
          entityId: params.entityId ?? null,
          eventKey: params.eventKey ?? null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return;
      }
      const msg = error instanceof Error ? error.message : 'Unknown notification error';
      this.logger.error(`Failed to create notification (${params.type}): ${msg}`);
    }
  }

  @OnEvent(BillingEvent.INVOICE_ISSUED)
  async onInvoiceIssued(event: InvoiceIssuedEvent): Promise<void> {
    try {
      const lease = await this.prisma.lease.findUnique({
        where: { id: event.leaseId },
        select: { tenant: { select: { userId: true } } },
      });
      if (!lease?.tenant.userId) return;
      await this.createSafe({
        userId: lease.tenant.userId,
        type: NotificationType.INVOICE_ISSUED,
        title: `New invoice ${event.invoiceNumber}`,
        body: `An invoice of type ${event.type} due on ${event.dueDate} has been issued.`,
        entityType: 'Invoice',
        entityId: event.invoiceId,
        eventKey: `invoice.issued:${event.invoiceId}:${lease.tenant.userId}`,
      });
    } catch (error) {
      this.logger.error(
        `onInvoiceIssued notification error: ${error instanceof Error ? error.message : 'err'}`,
      );
    }
  }

  @OnEvent(BillingEvent.PAYMENT_RECORDED)
  async onPaymentRecorded(event: PaymentRecordedEvent): Promise<void> {
    try {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: event.tenantId },
        select: { userId: true },
      });
      if (!tenant?.userId) return;
      await this.createSafe({
        userId: tenant.userId,
        type: NotificationType.PAYMENT_RECORDED,
        title: `Payment received (${event.receiptNumber})`,
        body: `Your payment recorded on ${event.paidAt} has been applied.`,
        entityType: 'Payment',
        entityId: event.paymentId,
        eventKey: `payment.recorded:${event.paymentId}:${tenant.userId}`,
      });
    } catch (error) {
      this.logger.error(
        `onPaymentRecorded notification error: ${error instanceof Error ? error.message : 'err'}`,
      );
    }
  }

  @OnEvent(MaintenanceEvent.WORK_ORDER_COMPLETED)
  async onWorkOrderCompleted(event: WorkOrderCompletedEvent): Promise<void> {
    try {
      if (!event.tenantId) return;
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: event.tenantId },
        select: { userId: true },
      });
      if (!tenant?.userId) return;
      await this.createSafe({
        userId: tenant.userId,
        type: NotificationType.WORK_ORDER_COMPLETED,
        title: `Work order ${event.workOrderNumber} completed`,
        body: 'Your maintenance request has been marked completed.',
        entityType: 'WorkOrder',
        entityId: event.workOrderId,
        eventKey: `work_order.completed:${event.workOrderId}:${tenant.userId}`,
      });
    } catch (error) {
      this.logger.error(
        `onWorkOrderCompleted notification error: ${error instanceof Error ? error.message : 'err'}`,
      );
    }
  }

  async listForUser(userId: string, page: number, limit: number, unreadOnly: boolean) {
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(unreadOnly ? { readAt: null } : {}),
    };
    const skip = (page - 1) * limit;
    const [data, total] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.notification.count({ where }),
    ]);
    return buildPaginatedResponse(data, total, page, limit);
  }

  async getUnreadCount(userId: string): Promise<{ unreadCount: number }> {
    const unreadCount = await this.prisma.notification.count({
      where: { userId, readAt: null },
    });
    return { unreadCount };
  }

  async markRead(userId: string, notificationId: string) {
    const notif = await this.prisma.notification.findFirst({
      where: { id: notificationId, userId },
    });
    if (!notif) {
      throw new NotFoundException('Notification not found.');
    }
    if (notif.readAt) return notif;
    return this.prisma.notification.update({
      where: { id: notif.id },
      data: { readAt: new Date() },
    });
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const res = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return { updated: res.count };
  }

  async getPreferences(userId: string) {
    const existing = await this.prisma.notificationPreference.findMany({
      where: { userId },
    });
    const byType = new Map(existing.map((p) => [p.type, p.emailEnabled]));
    return Object.values(NotificationType).map((type) => ({
      type,
      emailEnabled: byType.get(type) ?? true,
      inAppEnabled: true,
    }));
  }

  async updatePreferences(
    userId: string,
    updates: Array<{ type: NotificationType; emailEnabled: boolean }>,
  ) {
    for (const u of updates) {
      await this.prisma.notificationPreference.upsert({
        where: { userId_type: { userId, type: u.type } },
        update: { emailEnabled: u.emailEnabled },
        create: { userId, type: u.type, emailEnabled: u.emailEnabled },
      });
    }
    return this.getPreferences(userId);
  }

  @Cron('30 5 * * *', {
    name: 'notifications-retention-cleanup',
    timeZone: process.env.APP_TIMEZONE || 'UTC',
  })
  async handleRetentionCron(): Promise<void> {
    if (this.nodeEnv === 'test') return;
    await this.cleanupOldRead(new Date());
  }

  /**
   * Idempotent retention job removing read notifications older than 90 days.
   */
  async cleanupOldRead(referenceNow: Date | string): Promise<{ deletedCount: number }> {
    const now = typeof referenceNow === 'string' ? parseCalendarDate(referenceNow) : referenceNow;
    const cutoff = new Date(now.getTime() - 90 * 86_400_000);
    const res = await this.prisma.notification.deleteMany({
      where: {
        readAt: { not: null, lt: cutoff },
      },
    });
    this.logger.log(
      `Notification retention cleanup deleted ${res.count} old read notification(s).`,
    );
    return { deletedCount: res.count };
  }
}
