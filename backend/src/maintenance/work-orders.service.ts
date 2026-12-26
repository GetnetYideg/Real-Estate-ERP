import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  CostBorneBy,
  ExpenseStatus,
  InvoiceLineType,
  LeaseStatus,
  MaintenanceSettings,
  Prisma,
  Role,
  UnitStatus,
  UserStatus,
  VendorQuoteStatus,
  WorkOrderEventType,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { BillingEvent, InvoiceIssuedEvent, InvoiceVoidedEvent } from '../billing/billing.events';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { InvoiceGenerationService } from '../billing/invoice-generation.service';
import { NumberSequenceService } from '../billing/number-sequence.service';
import { PaymentsService } from '../billing/payments.service';
import {
  AuthenticatedUser,
  buildPaginatedResponse,
  PaginatedResponse,
  RequestMeta,
} from '../common';
import {
  addDays,
  formatCalendarDate,
  formatMoneyMinorUnits,
  getTodayCalendarDate,
  parseCalendarDate,
} from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { MailService } from '../mail/mail.service';
import { PrismaService } from '../prisma/prisma.service';
import { UnitsService } from '../units/units.service';
import { CreateWorkOrderDto } from './dto/create-work-order.dto';
import { ListExpensesQueryDto, ListWorkOrdersQueryDto } from './dto/list-work-orders-query.dto';
import {
  AddWorkOrderCommentDto,
  AdjustWorkOrderCostDto,
  AssignWorkOrderDto,
  CompleteWorkOrderDto,
  CreateVendorQuoteDto,
  RateWorkOrderDto,
  UpdateWorkOrderStatusDto,
} from './dto/work-order-actions.dto';
import { MaintenanceSettingsService } from './maintenance-settings.service';
import {
  ExpenseRecordedEvent,
  ExpenseReversedEvent,
  MaintenanceEvent,
  WorkOrderCompletedEvent,
} from './maintenance.events';
import { assertWorkOrderTransition } from './work-order-transitions';
import {
  EXPENSE_SELECT,
  ExpenseView,
  WORK_ORDER_SELECT,
  WorkOrderFullView,
} from './work-orders.select';

@Injectable()
export class WorkOrdersService {
  private readonly timezone: string;
  private readonly locale: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly numberSequence: NumberSequenceService,
    private readonly unitsService: UnitsService,
    private readonly invoiceGenerationService: InvoiceGenerationService,
    private readonly paymentsService: PaymentsService,
    private readonly billingSettingsService: BillingSettingsService,
    private readonly maintenanceSettingsService: MaintenanceSettingsService,
    private readonly mailService: MailService,
    private readonly eventEmitter: EventEmitter2,
    private readonly configService: ConfigService,
  ) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.timezone = app?.timezone ?? 'UTC';
    this.locale = app?.locale ?? 'en-US';
  }

  // ---------------------------------------------------------------------------
  // Intake
  // ---------------------------------------------------------------------------

  async create(
    dto: CreateWorkOrderDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<ReturnType<WorkOrdersService['projectForRole']>> {
    let unitId: string;
    let propertyId: string;
    let tenantId: string | null = null;
    let requiresUnitDowntime = false;

    if (requester.role === Role.TENANT) {
      if (dto.unitId !== undefined || dto.tenantId !== undefined) {
        throw new BadRequestException(
          'Tenants cannot specify unitId or tenantId; the request is automatically linked to your active lease.',
        );
      }
      if (dto.priority === WorkOrderPriority.EMERGENCY && dto.emergencyConfirmed !== true) {
        throw new BadRequestException(
          'EMERGENCY priority requests require emergencyConfirmed=true.',
        );
      }

      const activeLease = await this.prisma.lease.findFirst({
        where: {
          tenant: { userId: requester.id, deletedAt: null },
          status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] },
        },
        select: {
          id: true,
          tenantId: true,
          unitId: true,
          unit: { select: { propertyId: true } },
        },
        orderBy: { startDate: 'desc' },
      });

      if (!activeLease) {
        throw new BadRequestException(
          'You must have an ACTIVE or EXPIRING lease to submit a maintenance request.',
        );
      }

      unitId = activeLease.unitId;
      propertyId = activeLease.unit.propertyId;
      tenantId = activeLease.tenantId;
    } else {
      if (!dto.unitId) {
        throw new BadRequestException('unitId is required for staff-created work orders.');
      }
      const unit = await this.prisma.unit.findFirst({
        where: { id: dto.unitId, deletedAt: null, property: { deletedAt: null } },
        select: { id: true, propertyId: true },
      });
      if (!unit) {
        throw new NotFoundException('Unit not found.');
      }
      unitId = unit.id;
      propertyId = unit.propertyId;
      requiresUnitDowntime = dto.requiresUnitDowntime === true;

      if (dto.tenantId) {
        const tenant = await this.prisma.tenant.findFirst({
          where: { id: dto.tenantId, deletedAt: null },
          select: { id: true },
        });
        if (!tenant) {
          throw new NotFoundException('Tenant not found.');
        }
        tenantId = tenant.id;
      }
    }

    const now = new Date();
    const wo = await this.prisma.$transaction(async (tx) => {
      const workOrderNumber = await this.numberSequence.nextWorkOrderNumber(
        tx,
        now.getUTCFullYear(),
      );

      const created = await tx.workOrder.create({
        data: {
          workOrderNumber,
          unitId,
          propertyId,
          tenantId,
          createdById: requester.id,
          title: dto.title,
          description: dto.description,
          category: dto.category,
          priority: dto.priority,
          status: WorkOrderStatus.OPEN,
          requiresUnitDowntime,
          emergencyConfirmed: dto.priority === WorkOrderPriority.EMERGENCY,
          events: {
            create: {
              type: WorkOrderEventType.CREATED,
              actorId: requester.id,
              body: `Work order created (${dto.priority} priority).`,
              isInternal: false,
            },
          },
        },
        select: WORK_ORDER_SELECT,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_CREATED,
          entity: 'WorkOrder',
          entityId: created.id,
          after: {
            workOrderNumber: created.workOrderNumber,
            propertyId: created.propertyId,
            unitId: created.unitId,
            tenantId: created.tenantId,
            priority: created.priority,
            category: created.category,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return created;
    });

    await this.notifyManagersCreated(wo);
    if (wo.tenant?.user.email) {
      await this.mailService.sendWorkOrderCreatedEmail({
        to: wo.tenant.user.email,
        recipientName: wo.tenant.name,
        workOrderNumber: wo.workOrderNumber,
        title: wo.title,
        priority: wo.priority,
        propertyName: wo.property.name,
        unitNumber: wo.unit.unitNumber,
      });
    }

    return this.projectForRole(wo, requester.role);
  }

  // ---------------------------------------------------------------------------
  // Assignment & Unassignment
  // ---------------------------------------------------------------------------

  async assign(
    id: string,
    dto: AssignWorkOrderDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ) {
    const existing = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('Work order not found.');
    }

    if (dto.vendorId === null) {
      return this.unassignInternal(existing, requester, 'Unassigned by manager.', meta);
    }

    if (!dto.vendorId) {
      throw new BadRequestException('vendorId is required (or pass null to unassign).');
    }

    const vendor = await this.prisma.vendor.findFirst({
      where: { id: dto.vendorId, deletedAt: null },
      include: { user: { select: { email: true } } },
    });
    if (!vendor) {
      throw new NotFoundException('Vendor not found.');
    }
    if (!vendor.isActive) {
      throw new BadRequestException('Cannot assign an inactive vendor.');
    }

    if (existing.status === WorkOrderStatus.OPEN) {
      assertWorkOrderTransition(existing.status, WorkOrderStatus.ASSIGNED);
    } else if (existing.status !== WorkOrderStatus.ASSIGNED) {
      throw new ConflictException(
        `Cannot assign a vendor while work order is in status ${existing.status}.`,
      );
    }

    const warnings: string[] = [];
    if (vendor.category !== existing.category) {
      warnings.push(
        `Vendor category (${vendor.category}) does not match work order category (${existing.category}).`,
      );
    }

    const settings = await this.maintenanceSettingsService.getSettings();
    const scheduledFor =
      dto.scheduledFor !== undefined
        ? dto.scheduledFor
          ? new Date(dto.scheduledFor)
          : null
        : existing.scheduledFor;

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.workOrder.update({
        where: { id: existing.id },
        data: {
          vendorId: vendor.id,
          status: WorkOrderStatus.ASSIGNED,
          assignedAt: new Date(),
          scheduledFor,
          ...(dto.estimatedCost !== undefined ? { estimatedCost: dto.estimatedCost } : {}),
        },
        select: WORK_ORDER_SELECT,
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: saved.id,
          type: WorkOrderEventType.ASSIGNED,
          actorId: requester.id,
          body: `Assigned to vendor ${vendor.name}.`,
          metadata: {
            vendorId: vendor.id,
            scheduledFor: scheduledFor ? scheduledFor.toISOString() : null,
            estimatedCost: saved.estimatedCost,
          },
          isInternal: false,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_ASSIGNED,
          entity: 'WorkOrder',
          entityId: saved.id,
          before: { status: existing.status, vendorId: existing.vendorId },
          after: {
            status: saved.status,
            vendorId: vendor.id,
            estimatedCost: saved.estimatedCost,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tx.workOrder.findUniqueOrThrow({
        where: { id: saved.id },
        select: WORK_ORDER_SELECT,
      });
    });

    const schedLabel = updated.scheduledFor ? updated.scheduledFor.toISOString() : null;
    const vendorEmail = updated.vendor?.user?.email ?? updated.vendor?.email;
    if (vendorEmail) {
      await this.mailService.sendWorkOrderAssignedEmail({
        to: vendorEmail,
        recipientName: updated.vendor!.name,
        workOrderNumber: updated.workOrderNumber,
        title: updated.title,
        propertyName: updated.property.name,
        unitNumber: updated.unit.unitNumber,
        scheduledFor: schedLabel,
      });
    }
    if (updated.tenant?.user.email) {
      await this.mailService.sendWorkOrderAssignedEmail({
        to: updated.tenant.user.email,
        recipientName: updated.tenant.name,
        workOrderNumber: updated.workOrderNumber,
        title: updated.title,
        propertyName: updated.property.name,
        unitNumber: updated.unit.unitNumber,
        scheduledFor: schedLabel,
      });
    }

    await this.maybeNotifyOwnerThreshold(updated, settings);

    return {
      workOrder: this.projectForRole(updated, requester.role),
      warnings,
    };
  }

  // ---------------------------------------------------------------------------
  // Quotes & Owner Approval
  // ---------------------------------------------------------------------------

  async addQuote(
    workOrderId: string,
    dto: CreateVendorQuoteDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id: workOrderId },
      select: WORK_ORDER_SELECT,
    });
    if (!wo) {
      throw new NotFoundException('Work order not found.');
    }

    if (wo.status !== WorkOrderStatus.OPEN && wo.status !== WorkOrderStatus.ASSIGNED) {
      throw new ConflictException(`Cannot add a quote when work order is ${wo.status}.`);
    }

    let vendorId: string;
    if (requester.role === Role.VENDOR) {
      const ownVendor = await this.prisma.vendor.findFirst({
        where: { userId: requester.id, deletedAt: null },
        select: { id: true },
      });
      if (!ownVendor || wo.vendorId !== ownVendor.id) {
        throw new ForbiddenException('You can only submit quotes for work orders assigned to you.');
      }
      vendorId = ownVendor.id;
    } else {
      if (!dto.vendorId) {
        throw new BadRequestException('vendorId is required when staff submits a quote.');
      }
      const vendor = await this.prisma.vendor.findFirst({
        where: { id: dto.vendorId, deletedAt: null, isActive: true },
        select: { id: true },
      });
      if (!vendor) {
        throw new NotFoundException('Active vendor not found.');
      }
      vendorId = vendor.id;
    }

    const validUntil = parseCalendarDate(dto.validUntil);
    const quote = await this.prisma.$transaction(async (tx) => {
      const created = await tx.vendorQuote.create({
        data: {
          workOrderId: wo.id,
          vendorId,
          amount: dto.amount,
          description: dto.description,
          validUntil,
          status: VendorQuoteStatus.PENDING,
        },
        include: { vendor: { select: { id: true, name: true } } },
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: wo.id,
          type: WorkOrderEventType.QUOTE_ADDED,
          actorId: requester.id,
          body: `Quote added by ${created.vendor.name}.`,
          metadata: { quoteId: created.id, vendorId, amount: created.amount },
          isInternal: true,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_QUOTE_ADDED,
          entity: 'VendorQuote',
          entityId: created.id,
          after: { workOrderId: wo.id, vendorId, amount: created.amount },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return created;
    });

    return quote;
  }

  async acceptQuote(
    workOrderId: string,
    quoteId: string,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ) {
    const today = getTodayCalendarDate(this.timezone, referenceNow);
    const settings = await this.maintenanceSettingsService.getSettings();

    const quote = await this.prisma.vendorQuote.findFirst({
      where: { id: quoteId, workOrderId },
      include: { vendor: { select: { id: true, name: true } } },
    });
    if (!quote) {
      throw new NotFoundException('Quote not found for this work order.');
    }

    if (
      quote.status === VendorQuoteStatus.EXPIRED ||
      quote.validUntil.getTime() < today.getTime()
    ) {
      if (quote.status === VendorQuoteStatus.PENDING) {
        await this.prisma.vendorQuote.update({
          where: { id: quote.id },
          data: { status: VendorQuoteStatus.EXPIRED },
        });
      }
      throw new ConflictException('Cannot accept an expired quote.');
    }

    if (quote.status !== VendorQuoteStatus.PENDING) {
      throw new ConflictException(`Cannot accept a quote in status ${quote.status}.`);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.vendorQuote.update({
        where: { id: quote.id },
        data: { status: VendorQuoteStatus.ACCEPTED },
      });

      await tx.vendorQuote.updateMany({
        where: {
          workOrderId,
          id: { not: quote.id },
          status: VendorQuoteStatus.PENDING,
        },
        data: { status: VendorQuoteStatus.REJECTED },
      });

      await tx.workOrder.update({
        where: { id: workOrderId },
        data: { estimatedCost: quote.amount },
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId,
          type: WorkOrderEventType.QUOTE_ACCEPTED,
          actorId: requester.id,
          body: `Accepted quote from ${quote.vendor.name}.`,
          metadata: { quoteId: quote.id, vendorId: quote.vendorId, amount: quote.amount },
          isInternal: true,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_QUOTE_ACCEPTED,
          entity: 'VendorQuote',
          entityId: quote.id,
          after: { workOrderId, vendorId: quote.vendorId, estimatedCost: quote.amount },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tx.workOrder.findUniqueOrThrow({
        where: { id: workOrderId },
        select: WORK_ORDER_SELECT,
      });
    });

    await this.maybeNotifyOwnerThreshold(updated, settings);

    return this.projectForRole(updated, requester.role);
  }

  async approve(id: string, requester: AuthenticatedUser, meta: RequestMeta = {}) {
    const existing = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('Work order not found.');
    }

    if (requester.role === Role.OWNER && existing.property.owner.userId !== requester.id) {
      throw new ForbiddenException(
        'You do not have permission to approve work orders for this property.',
      );
    }

    if (existing.ownerApprovedAt) {
      return this.projectForRole(existing, requester.role);
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.workOrder.update({
        where: { id: existing.id },
        data: {
          ownerApprovedAt: new Date(),
          ownerApprovedById: requester.id,
        },
        select: WORK_ORDER_SELECT,
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: saved.id,
          type: WorkOrderEventType.APPROVED,
          actorId: requester.id,
          body: 'Work order approved for execution.',
          isInternal: false,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_APPROVED,
          entity: 'WorkOrder',
          entityId: saved.id,
          after: { ownerApprovedAt: saved.ownerApprovedAt?.toISOString() },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tx.workOrder.findUniqueOrThrow({
        where: { id: saved.id },
        select: WORK_ORDER_SELECT,
      });
    });

    return this.projectForRole(updated, requester.role);
  }

  // ---------------------------------------------------------------------------
  // Execution, Unit Downtime, Comments
  // ---------------------------------------------------------------------------

  async updateStatus(
    id: string,
    dto: UpdateWorkOrderStatusDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ) {
    const existing = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('Work order not found.');
    }

    if (requester.role === Role.VENDOR) {
      if (existing.vendor?.userId !== requester.id) {
        throw new ForbiddenException('You are not assigned to this work order.');
      }
      if (dto.status !== WorkOrderStatus.IN_PROGRESS && dto.status !== WorkOrderStatus.OPEN) {
        throw new ForbiddenException(
          'Vendors may only decline (OPEN) or start (IN_PROGRESS) assigned work orders.',
        );
      }
      if (existing.status === WorkOrderStatus.COMPLETED) {
        throw new ForbiddenException('Vendors cannot reopen completed work orders.');
      }
    }

    if (dto.status === WorkOrderStatus.OPEN) {
      return this.unassignInternal(
        existing,
        requester,
        dto.reason ?? dto.note ?? 'Unassigned / declined.',
        meta,
      );
    }

    assertWorkOrderTransition(existing.status, dto.status);

    const warnings: string[] = [];
    const emittedBillingEvents: Array<{ name: string; payload: unknown }> = [];
    const emittedMaintenanceEvents: Array<{ name: string; payload: unknown }> = [];
    let notifyEmergencyOwnerBypass = false;

    const settings = await this.maintenanceSettingsService.getSettings();
    const billingSettings = await this.billingSettingsService.getSettings();
    const today = getTodayCalendarDate(this.timezone, referenceNow);

    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.status === WorkOrderStatus.IN_PROGRESS) {
        // Starting from ASSIGNED checks approval threshold
        if (existing.status === WorkOrderStatus.ASSIGNED) {
          if (
            existing.estimatedCost !== null &&
            existing.estimatedCost > settings.ownerApprovalThreshold &&
            !existing.ownerApprovedAt
          ) {
            if (existing.priority === WorkOrderPriority.EMERGENCY) {
              notifyEmergencyOwnerBypass = true;
            } else {
              throw new ConflictException(
                'Owner approval is required before starting this work order (estimatedCost exceeds ownerApprovalThreshold).',
              );
            }
          }
        }

        // Reopening from COMPLETED reverses any active RECORDED expense and unpaid tenant charge
        if (existing.status === WorkOrderStatus.COMPLETED) {
          if (!dto.reason) {
            throw new BadRequestException('A reason is required when reopening a work order.');
          }
          const rev = await this.reverseActiveExpenseInTx(
            tx,
            existing,
            dto.reason,
            requester.id,
            meta,
          );
          emittedMaintenanceEvents.push(...rev.maintenanceEvents);
          emittedBillingEvents.push(...rev.billingEvents);
        }

        // Unit downtime policy
        if (existing.requiresUnitDowntime) {
          await this.unitsService.setMaintenanceStatus(
            tx,
            existing.unitId,
            true,
            requester.id,
            meta,
          );

          const upcomingLease = await tx.lease.findFirst({
            where: {
              unitId: existing.unitId,
              status: LeaseStatus.ACTIVE,
              startDate: { gt: today, lte: addDays(today, 30) },
            },
            select: { id: true, startDate: true },
          });
          if (upcomingLease) {
            warnings.push(
              `Unit has an ACTIVE lease starting soon on ${formatCalendarDate(upcomingLease.startDate)}.`,
            );
          }
        }

        await tx.workOrder.update({
          where: { id: existing.id },
          data: {
            status: WorkOrderStatus.IN_PROGRESS,
            startedAt: existing.startedAt ?? new Date(),
            ...(existing.status === WorkOrderStatus.COMPLETED
              ? {
                  completedAt: null,
                  costBorneBy: null,
                  costBorneReason: null,
                  tenantChargeInvoiceId: null,
                }
              : {}),
          },
        });
      } else if (dto.status === WorkOrderStatus.CLOSED) {
        const activeExpense = await tx.expense.findFirst({
          where: { workOrderId: existing.id, status: ExpenseStatus.RECORDED },
          select: { id: true },
        });

        let finalCostBorneBy = existing.costBorneBy;
        let finalCostBorneReason = existing.costBorneReason;
        let tenantInvoiceId = existing.tenantChargeInvoiceId;

        // Vendor-submitted completion leaves costBorneBy=null until manager review on CLOSE.
        if (!activeExpense && existing.actualCost !== null && existing.actualCost > 0) {
          const chosenBearer = dto.costBorneBy ?? existing.costBorneBy;
          if (!chosenBearer) {
            throw new BadRequestException(
              'costBorneBy is required when closing a completed work order with actualCost > 0 and no recorded expense.',
            );
          }
          finalCostBorneBy = chosenBearer;
          finalCostBorneReason = dto.costBorneReason ?? existing.costBorneReason ?? null;

          const posted = await this.postExpenseAndChargeInTx(tx, {
            workOrder: existing,
            amount: existing.actualCost,
            costBorneBy: chosenBearer,
            costBorneReason: finalCostBorneReason,
            expenseDate: existing.completedAt ? parseCalendarDate(existing.completedAt) : today,
            actorUserId: requester.id,
            tenantChargeDueDays: settings.tenantChargeDueDays,
            meta,
          });
          tenantInvoiceId = posted.tenantInvoiceId ?? tenantInvoiceId;
          emittedMaintenanceEvents.push(...posted.maintenanceEvents);
          emittedBillingEvents.push(...posted.billingEvents);
        }

        await tx.workOrder.update({
          where: { id: existing.id },
          data: {
            status: WorkOrderStatus.CLOSED,
            closedAt: new Date(),
            costBorneBy: finalCostBorneBy,
            costBorneReason: finalCostBorneReason,
            tenantChargeInvoiceId: tenantInvoiceId,
          },
        });
      } else if (dto.status === WorkOrderStatus.CANCELLED) {
        if (!dto.reason) {
          throw new BadRequestException('A reason is required when cancelling a work order.');
        }

        const rev = await this.reverseActiveExpenseInTx(
          tx,
          existing,
          dto.reason,
          requester.id,
          meta,
        );
        emittedMaintenanceEvents.push(...rev.maintenanceEvents);
        emittedBillingEvents.push(...rev.billingEvents);

        await tx.workOrder.update({
          where: { id: existing.id },
          data: {
            status: WorkOrderStatus.CANCELLED,
            cancelledAt: new Date(),
            cancellationReason: dto.reason,
          },
        });

        if (existing.requiresUnitDowntime && existing.status === WorkOrderStatus.IN_PROGRESS) {
          await this.restoreUnitIfNoOtherDowntime(
            tx,
            existing.unitId,
            existing.id,
            requester.id,
            meta,
          );
        }
      }

      await tx.workOrderEvent.create({
        data: {
          workOrderId: existing.id,
          type: WorkOrderEventType.STATUS_CHANGED,
          actorId: requester.id,
          body:
            dto.reason ?? dto.note ?? `Status changed from ${existing.status} to ${dto.status}.`,
          metadata: { from: existing.status, to: dto.status },
          isInternal: false,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action:
            dto.status === WorkOrderStatus.CANCELLED
              ? AuditAction.WORK_ORDER_CANCELLED
              : AuditAction.WORK_ORDER_STATUS_CHANGED,
          entity: 'WorkOrder',
          entityId: existing.id,
          before: { status: existing.status },
          after: { status: dto.status, reason: dto.reason ?? null },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tx.workOrder.findUniqueOrThrow({
        where: { id: existing.id },
        select: WORK_ORDER_SELECT,
      });
    });

    for (const ev of emittedMaintenanceEvents) this.eventEmitter.emit(ev.name, ev.payload);
    for (const ev of emittedBillingEvents) this.eventEmitter.emit(ev.name, ev.payload);

    if (notifyEmergencyOwnerBypass && updated.property.owner.user.email) {
      await this.mailService.sendWorkOrderApprovalEmail({
        to: updated.property.owner.user.email,
        ownerName: updated.property.owner.name,
        workOrderNumber: updated.workOrderNumber,
        title: updated.title,
        estimatedCostFormatted: formatMoneyMinorUnits(
          updated.estimatedCost ?? 0,
          billingSettings.currency,
          this.locale,
        ),
        isEmergencyBypass: true,
      });
    }

    if (
      updated.tenant?.user.email &&
      (dto.status === WorkOrderStatus.IN_PROGRESS || dto.status === WorkOrderStatus.CLOSED)
    ) {
      await this.mailService.sendWorkOrderStatusEmail({
        to: updated.tenant.user.email,
        recipientName: updated.tenant.name,
        workOrderNumber: updated.workOrderNumber,
        title: updated.title,
        status: dto.status,
        note: dto.note ?? dto.reason,
      });
    }

    return {
      workOrder: this.projectForRole(updated, requester.role),
      warnings,
    };
  }

  async addComment(
    id: string,
    dto: AddWorkOrderCommentDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!wo) {
      throw new NotFoundException('Work order not found.');
    }

    this.assertReadAccess(wo, requester);

    const isInternal = dto.isInternal === true;
    if (
      isInternal &&
      (requester.role === Role.TENANT ||
        requester.role === Role.VENDOR ||
        requester.role === Role.OWNER)
    ) {
      throw new ForbiddenException('Only staff may post internal comments.');
    }

    if (requester.role === Role.OWNER) {
      throw new ForbiddenException('Owners have read-only access to work order timelines.');
    }

    const event = await this.prisma.$transaction(async (tx) => {
      const created = await tx.workOrderEvent.create({
        data: {
          workOrderId: wo.id,
          type: WorkOrderEventType.COMMENT,
          actorId: requester.id,
          body: dto.body,
          isInternal,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_COMMENT_ADDED,
          entity: 'WorkOrder',
          entityId: wo.id,
          after: { eventId: created.id, isInternal },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return created;
    });

    return event;
  }

  // ---------------------------------------------------------------------------
  // Completion, Expenses & Ratings
  // ---------------------------------------------------------------------------

  async complete(
    id: string,
    dto: CompleteWorkOrderDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ) {
    const existing = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('Work order not found.');
    }

    const isVendor = requester.role === Role.VENDOR;
    if (isVendor) {
      if (existing.vendor?.userId !== requester.id) {
        throw new ForbiddenException('You are not assigned to this work order.');
      }
      if (dto.costBorneBy !== undefined) {
        throw new ForbiddenException(
          'Vendors cannot set costBorneBy; a manager will confirm who bears the cost on review.',
        );
      }
    }

    assertWorkOrderTransition(existing.status, WorkOrderStatus.COMPLETED);

    if (!isVendor && dto.actualCost > 0 && !dto.costBorneBy) {
      throw new BadRequestException('costBorneBy is required when actualCost > 0.');
    }

    const settings = await this.maintenanceSettingsService.getSettings();
    const today = getTodayCalendarDate(this.timezone, referenceNow);
    const completedAt = dto.completedAt ? new Date(dto.completedAt) : new Date();
    const expenseDate = parseCalendarDate(completedAt);

    const emittedMaintenanceEvents: Array<{ name: string; payload: unknown }> = [];
    const emittedBillingEvents: Array<{ name: string; payload: unknown }> = [];

    const updated = await this.prisma.$transaction(async (tx) => {
      let tenantInvoiceId: string | null = existing.tenantChargeInvoiceId;

      if (!isVendor && dto.actualCost > 0 && dto.costBorneBy) {
        const posted = await this.postExpenseAndChargeInTx(tx, {
          workOrder: existing,
          amount: dto.actualCost,
          costBorneBy: dto.costBorneBy,
          costBorneReason: dto.costBorneReason ?? null,
          expenseDate,
          actorUserId: requester.id,
          tenantChargeDueDays: settings.tenantChargeDueDays,
          meta,
        });
        tenantInvoiceId = posted.tenantInvoiceId;
        emittedMaintenanceEvents.push(...posted.maintenanceEvents);
        emittedBillingEvents.push(...posted.billingEvents);
      }

      if (existing.requiresUnitDowntime) {
        await this.restoreUnitIfNoOtherDowntime(
          tx,
          existing.unitId,
          existing.id,
          requester.id,
          meta,
        );
      }

      await tx.workOrder.update({
        where: { id: existing.id },
        data: {
          status: WorkOrderStatus.COMPLETED,
          completedAt,
          actualCost: dto.actualCost,
          costBorneBy: isVendor ? null : (dto.costBorneBy ?? null),
          costBorneReason: isVendor ? null : (dto.costBorneReason ?? null),
          completionNotes: dto.completionNotes ?? null,
          tenantChargeInvoiceId: tenantInvoiceId,
        },
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: existing.id,
          type: WorkOrderEventType.STATUS_CHANGED,
          actorId: requester.id,
          body: dto.completionNotes ?? 'Work order marked COMPLETED.',
          metadata: {
            from: existing.status,
            to: WorkOrderStatus.COMPLETED,
            actualCost: dto.actualCost,
          },
          isInternal: false,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_COMPLETED,
          entity: 'WorkOrder',
          entityId: existing.id,
          before: { status: existing.status },
          after: {
            status: WorkOrderStatus.COMPLETED,
            actualCost: dto.actualCost,
            costBorneBy: isVendor ? null : (dto.costBorneBy ?? null),
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      const woCompletedEvent: WorkOrderCompletedEvent = {
        workOrderId: existing.id,
        workOrderNumber: existing.workOrderNumber,
        propertyId: existing.propertyId,
        unitId: existing.unitId,
        tenantId: existing.tenantId,
        vendorId: existing.vendorId,
        actualCost: dto.actualCost,
        costBorneBy: isVendor ? null : (dto.costBorneBy ?? null),
        completedAt: formatCalendarDate(today),
      };
      emittedMaintenanceEvents.push({
        name: MaintenanceEvent.WORK_ORDER_COMPLETED,
        payload: woCompletedEvent,
      });

      return tx.workOrder.findUniqueOrThrow({
        where: { id: existing.id },
        select: WORK_ORDER_SELECT,
      });
    });

    for (const ev of emittedMaintenanceEvents) this.eventEmitter.emit(ev.name, ev.payload);
    for (const ev of emittedBillingEvents) this.eventEmitter.emit(ev.name, ev.payload);

    if (updated.tenant?.user.email) {
      await this.mailService.sendWorkOrderStatusEmail({
        to: updated.tenant.user.email,
        recipientName: updated.tenant.name,
        workOrderNumber: updated.workOrderNumber,
        title: updated.title,
        status: WorkOrderStatus.COMPLETED,
        note: dto.completionNotes,
      });
    }

    return this.projectForRole(updated, requester.role);
  }

  async adjustCost(
    id: string,
    dto: AdjustWorkOrderCostDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
    referenceNow?: Date,
  ) {
    const existing = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!existing) {
      throw new NotFoundException('Work order not found.');
    }

    if (
      existing.status !== WorkOrderStatus.COMPLETED &&
      existing.status !== WorkOrderStatus.CLOSED
    ) {
      throw new ConflictException(
        'Cost adjustments are only allowed on COMPLETED or CLOSED work orders.',
      );
    }

    const settings = await this.maintenanceSettingsService.getSettings();
    const today = getTodayCalendarDate(this.timezone, referenceNow);
    const emittedMaintenanceEvents: Array<{ name: string; payload: unknown }> = [];
    const emittedBillingEvents: Array<{ name: string; payload: unknown }> = [];

    const updated = await this.prisma.$transaction(async (tx) => {
      const rev = await this.reverseActiveExpenseInTx(tx, existing, dto.reason, requester.id, meta);
      emittedMaintenanceEvents.push(...rev.maintenanceEvents);
      emittedBillingEvents.push(...rev.billingEvents);

      let newTenantInvoiceId: string | null = null;
      if (dto.actualCost > 0) {
        const posted = await this.postExpenseAndChargeInTx(tx, {
          workOrder: existing,
          amount: dto.actualCost,
          costBorneBy: dto.costBorneBy,
          costBorneReason: dto.costBorneReason ?? null,
          expenseDate: today,
          actorUserId: requester.id,
          tenantChargeDueDays: settings.tenantChargeDueDays,
          replacesExpenseId: rev.reversedExpenseId,
          meta,
        });
        newTenantInvoiceId = posted.tenantInvoiceId;
        emittedMaintenanceEvents.push(...posted.maintenanceEvents);
        emittedBillingEvents.push(...posted.billingEvents);
      }

      await tx.workOrder.update({
        where: { id: existing.id },
        data: {
          actualCost: dto.actualCost,
          costBorneBy: dto.costBorneBy,
          costBorneReason: dto.costBorneReason ?? null,
          tenantChargeInvoiceId: newTenantInvoiceId,
        },
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: existing.id,
          type: WorkOrderEventType.COST_ADJUSTED,
          actorId: requester.id,
          body: `Cost adjusted: ${dto.reason}`,
          metadata: {
            previousCost: existing.actualCost,
            newCost: dto.actualCost,
            costBorneBy: dto.costBorneBy,
          },
          isInternal: true,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_COST_ADJUSTED,
          entity: 'WorkOrder',
          entityId: existing.id,
          before: { actualCost: existing.actualCost, costBorneBy: existing.costBorneBy },
          after: {
            actualCost: dto.actualCost,
            costBorneBy: dto.costBorneBy,
            reason: dto.reason,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tx.workOrder.findUniqueOrThrow({
        where: { id: existing.id },
        select: WORK_ORDER_SELECT,
      });
    });

    for (const ev of emittedMaintenanceEvents) this.eventEmitter.emit(ev.name, ev.payload);
    for (const ev of emittedBillingEvents) this.eventEmitter.emit(ev.name, ev.payload);

    return this.projectForRole(updated, requester.role);
  }

  async rate(
    id: string,
    dto: RateWorkOrderDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!wo) {
      throw new NotFoundException('Work order not found.');
    }

    if (wo.status !== WorkOrderStatus.COMPLETED && wo.status !== WorkOrderStatus.CLOSED) {
      throw new ConflictException('Ratings can only be submitted after COMPLETED or CLOSED.');
    }
    if (!wo.vendorId) {
      throw new BadRequestException('Cannot rate a work order with no assigned vendor.');
    }
    if (wo.rating) {
      throw new ConflictException('This work order has already been rated.');
    }

    if (requester.role === Role.TENANT) {
      if (wo.tenant?.userId !== requester.id) {
        throw new ForbiddenException('You can only rate work orders you reported.');
      }
    } else if (requester.role !== Role.ADMIN && requester.role !== Role.PROPERTY_MANAGER) {
      throw new ForbiddenException('Only the reporting tenant or management can rate work orders.');
    }

    return this.prisma.$transaction(async (tx) => {
      const rating = await tx.vendorRating.create({
        data: {
          workOrderId: wo.id,
          vendorId: wo.vendorId!,
          rating: dto.rating,
          comment: dto.comment ?? null,
          ratedById: requester.id,
        },
      });

      const agg = await tx.vendorRating.aggregate({
        where: { vendorId: wo.vendorId! },
        _avg: { rating: true },
        _count: { rating: true },
      });

      await tx.vendor.update({
        where: { id: wo.vendorId! },
        data: {
          averageRating: agg._avg.rating !== null ? agg._avg.rating.toFixed(2) : null,
          ratingCount: agg._count.rating,
        },
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: wo.id,
          type: WorkOrderEventType.RATED,
          actorId: requester.id,
          body: `Rated vendor ${dto.rating}/5.`,
          isInternal: false,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_RATED,
          entity: 'VendorRating',
          entityId: rating.id,
          after: { workOrderId: wo.id, vendorId: wo.vendorId, rating: dto.rating },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return rating;
    });
  }

  // ---------------------------------------------------------------------------
  // Queries & Role-Scoped Projections
  // ---------------------------------------------------------------------------

  async findAll(
    query: ListWorkOrdersQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<ReturnType<WorkOrdersService['projectForRole']>>> {
    const where: Prisma.WorkOrderWhereInput = {};

    if (requester.role === Role.TENANT) {
      where.tenant = { userId: requester.id, deletedAt: null };
    } else if (query.tenantId) {
      where.tenantId = query.tenantId;
    }

    if (requester.role === Role.VENDOR) {
      where.vendor = { userId: requester.id, deletedAt: null };
    } else if (query.vendorId) {
      where.vendorId = query.vendorId;
    }

    if (requester.role === Role.OWNER) {
      where.property = { owner: { userId: requester.id, deletedAt: null } };
      if (query.propertyId) where.propertyId = query.propertyId;
    } else if (query.propertyId) {
      where.propertyId = query.propertyId;
    }

    if (query.status) where.status = query.status;
    if (query.priority) where.priority = query.priority;
    if (query.category) where.category = query.category;
    if (query.unitId) where.unitId = query.unitId;
    if (query.costBorneBy && requester.role !== Role.VENDOR) where.costBorneBy = query.costBorneBy;
    if (query.overdue) {
      where.status = {
        in: [WorkOrderStatus.OPEN, WorkOrderStatus.ASSIGNED, WorkOrderStatus.IN_PROGRESS],
      };
      where.OR = [{ slaEscalatedAt: { not: null } }, { scheduleOverdueEscalatedAt: { not: null } }];
    }
    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) where.createdAt.gte = parseCalendarDate(query.from);
      if (query.to)
        where.createdAt.lte = new Date(parseCalendarDate(query.to).getTime() + 86_399_999);
    }
    if (query.search?.trim()) {
      const q = query.search.trim();
      const searchCond: Prisma.WorkOrderWhereInput[] = [
        { workOrderNumber: { contains: q, mode: 'insensitive' } },
        { title: { contains: q, mode: 'insensitive' } },
      ];
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: searchCond }];
        delete where.OR;
      } else {
        where.OR = searchCond;
      }
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: Prisma.WorkOrderOrderByWithRelationInput = { [query.sortBy]: query.sortOrder };

    const [rows, total] = await Promise.all([
      this.prisma.workOrder.findMany({
        where,
        select: WORK_ORDER_SELECT,
        orderBy,
        skip,
        take: query.limit,
      }),
      this.prisma.workOrder.count({ where }),
    ]);

    return buildPaginatedResponse(
      rows.map((row) => this.projectForRole(row, requester.role)),
      total,
      query.page,
      query.limit,
    );
  }

  async findOne(id: string, requester: AuthenticatedUser) {
    const wo = await this.prisma.workOrder.findUnique({
      where: { id },
      select: WORK_ORDER_SELECT,
    });
    if (!wo) {
      throw new NotFoundException('Work order not found.');
    }

    this.assertReadAccess(wo, requester);
    return this.projectForRole(wo, requester.role);
  }

  async listExpenses(
    query: ListExpensesQueryDto,
    requester: AuthenticatedUser,
  ): Promise<PaginatedResponse<ExpenseView>> {
    const where: Prisma.ExpenseWhereInput = {};

    if (requester.role === Role.OWNER) {
      where.property = { owner: { userId: requester.id, deletedAt: null } };
      if (query.propertyId) where.propertyId = query.propertyId;
    } else if (query.propertyId) {
      where.propertyId = query.propertyId;
    }

    if (query.unitId) where.unitId = query.unitId;
    if (query.category) where.category = query.category;
    if (query.costBorneBy) where.costBorneBy = query.costBorneBy;
    if (query.status) where.status = query.status;
    if (query.from || query.to) {
      where.expenseDate = {};
      if (query.from) where.expenseDate.gte = parseCalendarDate(query.from);
      if (query.to) where.expenseDate.lte = parseCalendarDate(query.to);
    }

    const skip = (query.page - 1) * query.limit;

    const [data, total] = await Promise.all([
      this.prisma.expense.findMany({
        where,
        select: EXPENSE_SELECT,
        orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.expense.count({ where }),
    ]);

    return buildPaginatedResponse(data, total, query.page, query.limit);
  }

  // ---------------------------------------------------------------------------
  // Internal helpers
  // ---------------------------------------------------------------------------

  private async unassignInternal(
    existing: WorkOrderFullView,
    requester: AuthenticatedUser,
    reason: string,
    meta: RequestMeta,
  ) {
    assertWorkOrderTransition(existing.status, WorkOrderStatus.OPEN);

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.workOrder.update({
        where: { id: existing.id },
        data: {
          status: WorkOrderStatus.OPEN,
          vendorId: null,
          assignedAt: null,
          scheduledFor: null,
        },
      });

      await tx.workOrderEvent.create({
        data: {
          workOrderId: existing.id,
          type: WorkOrderEventType.UNASSIGNED,
          actorId: requester.id,
          body: reason,
          metadata: { previousVendorId: existing.vendorId },
          isInternal: false,
        },
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.WORK_ORDER_UNASSIGNED,
          entity: 'WorkOrder',
          entityId: existing.id,
          before: { status: existing.status, vendorId: existing.vendorId },
          after: { status: WorkOrderStatus.OPEN, vendorId: null },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return tx.workOrder.findUniqueOrThrow({
        where: { id: existing.id },
        select: WORK_ORDER_SELECT,
      });
    });

    return { workOrder: this.projectForRole(updated, requester.role), warnings: [] as string[] };
  }

  private async postExpenseAndChargeInTx(
    tx: Prisma.TransactionClient,
    params: {
      workOrder: WorkOrderFullView;
      amount: number;
      costBorneBy: CostBorneBy;
      costBorneReason: string | null;
      expenseDate: Date;
      actorUserId: string | null;
      tenantChargeDueDays: number;
      replacesExpenseId?: string | null;
      meta: RequestMeta;
    },
  ): Promise<{
    tenantInvoiceId: string | null;
    maintenanceEvents: Array<{ name: string; payload: unknown }>;
    billingEvents: Array<{ name: string; payload: unknown }>;
  }> {
    const maintenanceEvents: Array<{ name: string; payload: unknown }> = [];
    const billingEvents: Array<{ name: string; payload: unknown }> = [];
    let tenantInvoiceId: string | null = null;

    // Idempotent guard: never create a second active RECORDED expense for the same work order.
    const existingActive = await tx.expense.findFirst({
      where: { workOrderId: params.workOrder.id, status: ExpenseStatus.RECORDED },
      select: { id: true },
    });
    if (existingActive) {
      return {
        tenantInvoiceId: params.workOrder.tenantChargeInvoiceId,
        maintenanceEvents,
        billingEvents,
      };
    }

    if (params.costBorneBy === CostBorneBy.TENANT) {
      if (!params.workOrder.tenantId) {
        throw new BadRequestException(
          'Cannot assign costBorneBy=TENANT when the work order is not linked to a tenant.',
        );
      }
      const activeLease = await tx.lease.findFirst({
        where: {
          tenantId: params.workOrder.tenantId,
          unitId: params.workOrder.unitId,
          status: { in: [LeaseStatus.ACTIVE, LeaseStatus.EXPIRING] },
        },
        select: { id: true },
        orderBy: { startDate: 'desc' },
      });
      if (!activeLease) {
        throw new BadRequestException(
          'Cannot charge tenant: no ACTIVE or EXPIRING lease found for this tenant and unit.',
        );
      }

      const issued = await this.invoiceGenerationService.createOtherChargeInvoiceInTx(tx, {
        leaseId: activeLease.id,
        tenantId: params.workOrder.tenantId,
        workOrderId: params.workOrder.id,
        amount: params.amount,
        description: `Maintenance charge (${params.workOrder.workOrderNumber}): ${params.workOrder.title}`,
        dueDays: params.tenantChargeDueDays,
        lineType: InvoiceLineType.MAINTENANCE_CHARGE,
        notes: params.costBorneReason ?? undefined,
        actorUserId: params.actorUserId,
        today: params.expenseDate,
      });

      tenantInvoiceId = issued.event.invoiceId;
      billingEvents.push({ name: BillingEvent.INVOICE_ISSUED, payload: issued.event });
    }

    const expense = await tx.expense.create({
      data: {
        propertyId: params.workOrder.propertyId,
        unitId: params.workOrder.unitId,
        workOrderId: params.workOrder.id,
        category: params.workOrder.category,
        description: params.workOrder.title,
        amount: params.amount,
        expenseDate: params.expenseDate,
        costBorneBy: params.costBorneBy,
        status: ExpenseStatus.RECORDED,
        recordedById: params.actorUserId,
        replacesExpenseId: params.replacesExpenseId ?? null,
      },
    });

    await tx.workOrderEvent.create({
      data: {
        workOrderId: params.workOrder.id,
        type: WorkOrderEventType.COST_RECORDED,
        actorId: params.actorUserId,
        body: `Expense recorded (${params.costBorneBy}).`,
        metadata: {
          expenseId: expense.id,
          amount: expense.amount,
          costBorneBy: expense.costBorneBy,
          tenantInvoiceId,
        },
        isInternal: true,
      },
    });

    await this.auditService.log(
      {
        userId: params.actorUserId,
        action: AuditAction.EXPENSE_RECORDED,
        entity: 'Expense',
        entityId: expense.id,
        after: {
          propertyId: expense.propertyId,
          unitId: expense.unitId,
          workOrderId: expense.workOrderId,
          amount: expense.amount,
          costBorneBy: expense.costBorneBy,
          replacesExpenseId: expense.replacesExpenseId,
        },
        ipAddress: params.meta.ipAddress,
        userAgent: params.meta.userAgent,
      },
      tx,
    );

    const expEvent: ExpenseRecordedEvent = {
      expenseId: expense.id,
      propertyId: expense.propertyId,
      unitId: expense.unitId,
      workOrderId: expense.workOrderId,
      category: expense.category,
      amount: expense.amount,
      costBorneBy: expense.costBorneBy,
      expenseDate: formatCalendarDate(expense.expenseDate),
    };
    maintenanceEvents.push({ name: MaintenanceEvent.EXPENSE_RECORDED, payload: expEvent });

    return { tenantInvoiceId, maintenanceEvents, billingEvents };
  }

  private async reverseActiveExpenseInTx(
    tx: Prisma.TransactionClient,
    workOrder: WorkOrderFullView,
    reason: string,
    actorUserId: string | null,
    meta: RequestMeta,
  ): Promise<{
    reversedExpenseId: string | null;
    maintenanceEvents: Array<{ name: string; payload: unknown }>;
    billingEvents: Array<{ name: string; payload: unknown }>;
  }> {
    const maintenanceEvents: Array<{ name: string; payload: unknown }> = [];
    const billingEvents: Array<{ name: string; payload: unknown }> = [];

    const activeExpense = await tx.expense.findFirst({
      where: { workOrderId: workOrder.id, status: ExpenseStatus.RECORDED },
    });

    if (!activeExpense) {
      return { reversedExpenseId: null, maintenanceEvents, billingEvents };
    }

    await tx.expense.update({
      where: { id: activeExpense.id },
      data: {
        status: ExpenseStatus.REVERSED,
        reversedAt: new Date(),
        reversalReason: reason,
      },
    });

    await this.auditService.log(
      {
        userId: actorUserId,
        action: AuditAction.EXPENSE_REVERSED,
        entity: 'Expense',
        entityId: activeExpense.id,
        before: { status: ExpenseStatus.RECORDED, amount: activeExpense.amount },
        after: { status: ExpenseStatus.REVERSED, reason },
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
      },
      tx,
    );

    const revEvent: ExpenseReversedEvent = {
      expenseId: activeExpense.id,
      propertyId: activeExpense.propertyId,
      unitId: activeExpense.unitId,
      workOrderId: activeExpense.workOrderId,
      amount: activeExpense.amount,
      costBorneBy: activeExpense.costBorneBy,
      reason,
    };
    maintenanceEvents.push({ name: MaintenanceEvent.EXPENSE_REVERSED, payload: revEvent });

    if (workOrder.tenantChargeInvoiceId) {
      const voidRes = await this.paymentsService.voidInvoiceInTx(
        tx,
        workOrder.tenantChargeInvoiceId,
        `Work order expense reversed: ${reason}`,
        actorUserId,
        meta,
      );
      const ev: InvoiceVoidedEvent = voidRes.event;
      billingEvents.push({ name: BillingEvent.INVOICE_VOIDED, payload: ev });
    }

    return { reversedExpenseId: activeExpense.id, maintenanceEvents, billingEvents };
  }

  private async restoreUnitIfNoOtherDowntime(
    tx: Prisma.TransactionClient,
    unitId: string,
    excludingWorkOrderId: string,
    actorUserId: string | null,
    meta: RequestMeta,
  ): Promise<void> {
    const otherActiveDowntime = await tx.workOrder.count({
      where: {
        unitId,
        id: { not: excludingWorkOrderId },
        status: WorkOrderStatus.IN_PROGRESS,
        requiresUnitDowntime: true,
      },
    });

    if (otherActiveDowntime === 0) {
      await this.unitsService.setMaintenanceStatus(tx, unitId, false, actorUserId, meta);
    }
  }

  private assertReadAccess(wo: WorkOrderFullView, requester: AuthenticatedUser): void {
    if (
      requester.role === Role.ADMIN ||
      requester.role === Role.PROPERTY_MANAGER ||
      requester.role === Role.ACCOUNTANT
    ) {
      return;
    }
    if (requester.role === Role.TENANT && wo.tenant?.userId === requester.id) return;
    if (requester.role === Role.VENDOR && wo.vendor?.userId === requester.id) return;
    if (requester.role === Role.OWNER && wo.property.owner.userId === requester.id) return;
    throw new ForbiddenException('You do not have permission to access this work order.');
  }

  /**
   * Role-scoped projection preventing leakage of internal notes, owner details,
   * or restricted financial fields to tenants and vendors.
   */
  projectForRole(wo: WorkOrderFullView, role: Role) {
    const isStaff =
      role === Role.ADMIN || role === Role.PROPERTY_MANAGER || role === Role.ACCOUNTANT;
    if (isStaff) {
      return wo;
    }

    const publicEvents = wo.events.filter((e) => !e.isInternal);

    if (role === Role.OWNER) {
      return {
        ...wo,
        events: publicEvents,
      };
    }

    if (role === Role.VENDOR) {
      return {
        id: wo.id,
        workOrderNumber: wo.workOrderNumber,
        unitId: wo.unitId,
        propertyId: wo.propertyId,
        title: wo.title,
        description: wo.description,
        category: wo.category,
        priority: wo.priority,
        status: wo.status,
        vendorId: wo.vendorId,
        assignedAt: wo.assignedAt,
        scheduledFor: wo.scheduledFor,
        startedAt: wo.startedAt,
        completedAt: wo.completedAt,
        closedAt: wo.closedAt,
        cancelledAt: wo.cancelledAt,
        cancellationReason: wo.cancellationReason,
        estimatedCost: wo.estimatedCost,
        actualCost: wo.actualCost,
        completionNotes: wo.completionNotes,
        requiresUnitDowntime: wo.requiresUnitDowntime,
        createdAt: wo.createdAt,
        updatedAt: wo.updatedAt,
        unit: wo.unit,
        property: {
          id: wo.property.id,
          name: wo.property.name,
          addressLine: wo.property.addressLine,
        },
        quotes: wo.quotes.filter((q) => q.vendorId === wo.vendorId),
        events: publicEvents,
        rating: wo.rating,
      };
    }

    // TENANT projection: no internal notes, no owner details, no vendor quotes/expenses
    return {
      id: wo.id,
      workOrderNumber: wo.workOrderNumber,
      unitId: wo.unitId,
      propertyId: wo.propertyId,
      tenantId: wo.tenantId,
      title: wo.title,
      description: wo.description,
      category: wo.category,
      priority: wo.priority,
      status: wo.status,
      scheduledFor: wo.scheduledFor,
      startedAt: wo.startedAt,
      completedAt: wo.completedAt,
      closedAt: wo.closedAt,
      cancelledAt: wo.cancelledAt,
      cancellationReason: wo.cancellationReason,
      completionNotes: wo.completionNotes,
      emergencyConfirmed: wo.emergencyConfirmed,
      tenantChargeInvoiceId: wo.tenantChargeInvoiceId,
      createdAt: wo.createdAt,
      updatedAt: wo.updatedAt,
      unit: wo.unit,
      property: {
        id: wo.property.id,
        name: wo.property.name,
        addressLine: wo.property.addressLine,
      },
      vendor: wo.vendor
        ? {
            id: wo.vendor.id,
            name: wo.vendor.name,
            category: wo.vendor.category,
          }
        : null,
      events: publicEvents,
      rating: wo.rating,
    };
  }

  private async notifyManagersCreated(wo: WorkOrderFullView): Promise<void> {
    const managers = await this.prisma.user.findMany({
      where: { role: Role.PROPERTY_MANAGER, status: UserStatus.ACTIVE },
      select: { email: true, staffProfile: { select: { name: true } } },
    });
    for (const mgr of managers) {
      await this.mailService.sendWorkOrderCreatedEmail({
        to: mgr.email,
        recipientName: mgr.staffProfile?.name ?? 'Property Manager',
        workOrderNumber: wo.workOrderNumber,
        title: wo.title,
        priority: wo.priority,
        propertyName: wo.property.name,
        unitNumber: wo.unit.unitNumber,
      });
    }
  }

  private async maybeNotifyOwnerThreshold(
    wo: WorkOrderFullView,
    settings: MaintenanceSettings,
  ): Promise<void> {
    if (
      wo.estimatedCost === null ||
      wo.estimatedCost <= settings.ownerApprovalThreshold ||
      wo.ownerApprovedAt
    ) {
      return;
    }

    const ownerEmail = wo.property.owner.user.email;
    if (!ownerEmail) return;

    const billingSettings = await this.billingSettingsService.getSettings();
    await this.mailService.sendWorkOrderApprovalEmail({
      to: ownerEmail,
      ownerName: wo.property.owner.name,
      workOrderNumber: wo.workOrderNumber,
      title: wo.title,
      estimatedCostFormatted: formatMoneyMinorUnits(
        wo.estimatedCost,
        billingSettings.currency,
        this.locale,
      ),
      isEmergencyBypass: wo.priority === WorkOrderPriority.EMERGENCY,
    });
  }
}

// Re-export helpers for clarity in type checks
export { InvoiceIssuedEvent, UnitStatus };
