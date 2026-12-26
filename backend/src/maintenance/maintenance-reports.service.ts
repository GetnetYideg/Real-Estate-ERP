import { Injectable } from '@nestjs/common';
import {
  ExpenseStatus,
  MaintenanceCategory,
  Prisma,
  WorkOrderPriority,
  WorkOrderStatus,
} from '@prisma/client';
import { parseCalendarDate } from '../common/utils/date.util';
import { roundHalfUpRatio } from '../common/utils/money.util';
import { PrismaService } from '../prisma/prisma.service';
import { MaintenanceCostReportQueryDto } from './dto/list-work-orders-query.dto';

@Injectable()
export class MaintenanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async getCostReport(query: MaintenanceCostReportQueryDto) {
    const where: Prisma.ExpenseWhereInput = {
      status: ExpenseStatus.RECORDED,
    };

    if (query.from || query.to) {
      where.expenseDate = {};
      if (query.from) where.expenseDate.gte = parseCalendarDate(query.from);
      if (query.to) where.expenseDate.lte = parseCalendarDate(query.to);
    }

    const expenses = await this.prisma.expense.findMany({
      where,
      select: {
        amount: true,
        category: true,
        propertyId: true,
        unitId: true,
        property: { select: { name: true } },
        unit: { select: { unitNumber: true } },
        workOrder: {
          select: {
            vendorId: true,
            vendor: { select: { name: true } },
          },
        },
      },
    });

    const groups = new Map<
      string,
      { key: string; label: string; count: number; totalCost: number }
    >();
    let grandTotal = 0;

    for (const exp of expenses) {
      let key: string;
      let label: string;

      switch (query.groupBy) {
        case 'unit':
          key = exp.unitId ?? 'unassigned';
          label = exp.unit
            ? `${exp.property.name} — ${exp.unit.unitNumber}`
            : `${exp.property.name} (Common)`;
          break;
        case 'category':
          key = exp.category;
          label = exp.category;
          break;
        case 'vendor':
          key = exp.workOrder?.vendorId ?? 'unassigned';
          label = exp.workOrder?.vendor?.name ?? 'No Vendor';
          break;
        case 'property':
        default:
          key = exp.propertyId;
          label = exp.property.name;
          break;
      }

      const existing = groups.get(key) ?? { key, label, count: 0, totalCost: 0 };
      existing.count += 1;
      existing.totalCost += exp.amount;
      groups.set(key, existing);
      grandTotal += exp.amount;
    }

    const items = Array.from(groups.values())
      .map((g) => ({
        ...g,
        averageCost: g.count === 0 ? 0 : roundHalfUpRatio(g.totalCost, 1, g.count),
      }))
      .sort((a, b) => b.totalCost - a.totalCost);

    return {
      groupBy: query.groupBy,
      from: query.from ?? null,
      to: query.to ?? null,
      totalCount: expenses.length,
      totalCost: grandTotal,
      averageCost: expenses.length === 0 ? 0 : roundHalfUpRatio(grandTotal, 1, expenses.length),
      groups: items,
    };
  }

  async getSummaryReport(referenceNow?: Date) {
    const now = referenceNow ?? new Date();
    const recurringCutoff = new Date(now.getTime() - 90 * 86_400_000);

    const workOrders = await this.prisma.workOrder.findMany({
      select: {
        status: true,
        priority: true,
        category: true,
        unitId: true,
        propertyId: true,
        createdAt: true,
        assignedAt: true,
        completedAt: true,
        slaEscalatedAt: true,
        scheduleOverdueEscalatedAt: true,
        unit: { select: { unitNumber: true } },
        property: { select: { name: true } },
      },
    });

    const openByPriority: Record<WorkOrderPriority, number> = {
      LOW: 0,
      MEDIUM: 0,
      HIGH: 0,
      EMERGENCY: 0,
    };

    let assignTotalHours = 0;
    let assignCount = 0;
    let completeTotalHours = 0;
    let completeCount = 0;
    let overdueCount = 0;

    const recurringMap = new Map<
      string,
      {
        unitId: string;
        unitNumber: string;
        propertyId: string;
        propertyName: string;
        category: MaintenanceCategory;
        count: number;
      }
    >();

    for (const wo of workOrders) {
      const isOpen =
        wo.status === WorkOrderStatus.OPEN ||
        wo.status === WorkOrderStatus.ASSIGNED ||
        wo.status === WorkOrderStatus.IN_PROGRESS;

      if (isOpen) {
        openByPriority[wo.priority] += 1;
        if (wo.slaEscalatedAt || wo.scheduleOverdueEscalatedAt) {
          overdueCount += 1;
        }
      }

      if (wo.assignedAt) {
        const hrs = (wo.assignedAt.getTime() - wo.createdAt.getTime()) / 3_600_000;
        if (hrs >= 0) {
          assignTotalHours += hrs;
          assignCount += 1;
        }
      }

      if (wo.completedAt && wo.assignedAt) {
        const hrs = (wo.completedAt.getTime() - wo.assignedAt.getTime()) / 3_600_000;
        if (hrs >= 0) {
          completeTotalHours += hrs;
          completeCount += 1;
        }
      }

      if (wo.createdAt.getTime() >= recurringCutoff.getTime()) {
        const key = `${wo.unitId}::${wo.category}`;
        const entry = recurringMap.get(key) ?? {
          unitId: wo.unitId,
          unitNumber: wo.unit.unitNumber,
          propertyId: wo.propertyId,
          propertyName: wo.property.name,
          category: wo.category,
          count: 0,
        };
        entry.count += 1;
        recurringMap.set(key, entry);
      }
    }

    const recurringIssues = Array.from(recurringMap.values())
      .filter((entry) => entry.count >= 3)
      .sort((a, b) => b.count - a.count);

    return {
      openByPriority,
      openTotal:
        openByPriority.LOW + openByPriority.MEDIUM + openByPriority.HIGH + openByPriority.EMERGENCY,
      overdueCount,
      averageHoursToAssign:
        assignCount === 0 ? null : Math.round((assignTotalHours / assignCount) * 100) / 100,
      averageHoursToComplete:
        completeCount === 0 ? null : Math.round((completeTotalHours / completeCount) * 100) / 100,
      recurringIssues,
    };
  }
}
