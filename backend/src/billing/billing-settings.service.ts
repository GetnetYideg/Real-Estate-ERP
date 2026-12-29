import { BadRequestException, Injectable } from '@nestjs/common';
import { BillingSettings, LateFeeType, Prisma } from '@prisma/client';
import { AuditAction } from '../audit/audit.actions';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser, RequestMeta } from '../common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateBillingSettingsDto } from './dto/update-billing-settings.dto';

export const BILLING_SETTINGS_ID = 'default';

@Injectable()
export class BillingSettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async getSettings(tx?: Prisma.TransactionClient): Promise<BillingSettings> {
    const client = tx ?? this.prisma;
    return client.billingSettings.upsert({
      where: { id: BILLING_SETTINGS_ID },
      update: {},
      create: { id: BILLING_SETTINGS_ID },
    });
  }

  async updateSettings(
    dto: UpdateBillingSettingsDto,
    requester: AuthenticatedUser,
    meta: RequestMeta = {},
  ): Promise<BillingSettings> {
    const existing = await this.getSettings();
    const effectiveType = dto.lateFeeType ?? existing.lateFeeType;
    const effectiveValue = dto.lateFeeValue ?? existing.lateFeeValue;

    if (effectiveType === LateFeeType.PERCENTAGE && effectiveValue > 10_000) {
      throw new BadRequestException(
        'PERCENTAGE lateFeeValue is in basis points and must be between 0 and 10000 (100.00%).',
      );
    }

    const updateData: Prisma.BillingSettingsUpdateInput = {};
    if (dto.gracePeriodDays !== undefined) updateData.gracePeriodDays = dto.gracePeriodDays;
    if (dto.lateFeeType !== undefined) updateData.lateFeeType = dto.lateFeeType;
    if (dto.lateFeeValue !== undefined) updateData.lateFeeValue = dto.lateFeeValue;
    if (dto.lateFeeCap !== undefined) updateData.lateFeeCap = dto.lateFeeCap;
    if (dto.invoiceLeadDays !== undefined) updateData.invoiceLeadDays = dto.invoiceLeadDays;
    if (dto.currency !== undefined) updateData.currency = dto.currency;
    if (dto.invoiceNumberPrefix !== undefined)
      updateData.invoiceNumberPrefix = dto.invoiceNumberPrefix;
    if (dto.receiptNumberPrefix !== undefined)
      updateData.receiptNumberPrefix = dto.receiptNumberPrefix;
    if (dto.exemptDepositFromLateFee !== undefined)
      updateData.exemptDepositFromLateFee = dto.exemptDepositFromLateFee;
    if (dto.overpaymentAsCredit !== undefined)
      updateData.overpaymentAsCredit = dto.overpaymentAsCredit;
    if (dto.paymentInstructions !== undefined)
      updateData.paymentInstructions = dto.paymentInstructions;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.billingSettings.update({
        where: { id: BILLING_SETTINGS_ID },
        data: updateData,
      });

      await this.auditService.log(
        {
          userId: requester.id,
          action: AuditAction.BILLING_SETTINGS_UPDATED,
          entity: 'BillingSettings',
          entityId: BILLING_SETTINGS_ID,
          before: {
            gracePeriodDays: existing.gracePeriodDays,
            lateFeeType: existing.lateFeeType,
            lateFeeValue: existing.lateFeeValue,
            lateFeeCap: existing.lateFeeCap,
            invoiceLeadDays: existing.invoiceLeadDays,
            currency: existing.currency,
            invoiceNumberPrefix: existing.invoiceNumberPrefix,
            receiptNumberPrefix: existing.receiptNumberPrefix,
            exemptDepositFromLateFee: existing.exemptDepositFromLateFee,
            overpaymentAsCredit: existing.overpaymentAsCredit,
          },
          after: {
            gracePeriodDays: updated.gracePeriodDays,
            lateFeeType: updated.lateFeeType,
            lateFeeValue: updated.lateFeeValue,
            lateFeeCap: updated.lateFeeCap,
            invoiceLeadDays: updated.invoiceLeadDays,
            currency: updated.currency,
            invoiceNumberPrefix: updated.invoiceNumberPrefix,
            receiptNumberPrefix: updated.receiptNumberPrefix,
            exemptDepositFromLateFee: updated.exemptDepositFromLateFee,
            overpaymentAsCredit: updated.overpaymentAsCredit,
          },
          ipAddress: meta.ipAddress,
          userAgent: meta.userAgent,
        },
        tx,
      );

      return updated;
    });
  }
}
