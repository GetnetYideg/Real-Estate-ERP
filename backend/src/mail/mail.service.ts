import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import { Transporter } from 'nodemailer';
import { AppConfig } from '../config/configuration';
import { maskUrlToken } from '../common/utils/crypto.util';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter;
  private readonly fromAddress: string;
  private readonly nodeEnv: string;

  constructor(private readonly configService: ConfigService) {
    const smtp = this.configService.get<AppConfig['smtp']>('smtp');
    this.nodeEnv = this.configService.get<string>('nodeEnv') ?? 'development';
    this.fromAddress = smtp?.from ?? 'Real Estate ERP <no-reply@realestate-erp.local>';

    const auth = smtp?.user && smtp?.pass ? { user: smtp.user, pass: smtp.pass } : undefined;

    this.transporter = nodemailer.createTransport({
      host: smtp?.host ?? 'localhost',
      port: smtp?.port ?? 1025,
      secure: smtp?.secure ?? false,
      auth,
    });
  }

  async sendInvitationEmail(params: {
    to: string;
    name: string;
    activationUrl: string;
    expiresInHours: number;
  }): Promise<boolean> {
    const { to, name, activationUrl, expiresInHours } = params;
    const subject = 'Activate your Real Estate ERP account';
    const text = [
      `Hello ${name},`,
      '',
      'You have been invited to join the Real Estate Management ERP.',
      `Please activate your account using the link below (expires in ${expiresInHours} hours):`,
      '',
      activationUrl,
      '',
      'If you did not expect this invitation, you can safely ignore this email.',
    ].join('\n');

    return this.sendMail({
      to,
      subject,
      text,
      contextLabel: 'invitation',
      maskedUrl: maskUrlToken(activationUrl),
    });
  }

  async sendPasswordResetEmail(params: {
    to: string;
    resetUrl: string;
    expiresInMinutes: number;
  }): Promise<boolean> {
    const { to, resetUrl, expiresInMinutes } = params;
    const subject = 'Reset your Real Estate ERP password';
    const text = [
      'Hello,',
      '',
      'A password reset was requested for your account.',
      `Use the link below to set a new password (expires in ${expiresInMinutes} minutes):`,
      '',
      resetUrl,
      '',
      'If you did not request a password reset, you can safely ignore this email.',
    ].join('\n');

    return this.sendMail({
      to,
      subject,
      text,
      contextLabel: 'password-reset',
      maskedUrl: maskUrlToken(resetUrl),
    });
  }

  async sendLeaseActivatedEmail(params: {
    to: string;
    tenantName: string;
    propertyName: string;
    unitNumber: string;
    startDate: string;
    endDate: string;
    rentFormatted: string;
    billingDay: number;
  }): Promise<boolean> {
    const subject = `Lease Activated — ${params.propertyName} Unit ${params.unitNumber}`;
    const text = [
      `Hello ${params.tenantName},`,
      '',
      `Your lease for ${params.propertyName}, Unit ${params.unitNumber} is now ACTIVE.`,
      `Term: ${params.startDate} to ${params.endDate}`,
      `Monthly Rent: ${params.rentFormatted} (billing day: ${params.billingDay})`,
      '',
      'Thank you for leasing with us.',
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'lease-activated',
    });
  }

  async sendLeaseReminderEmail(params: {
    to: string;
    recipientName: string;
    propertyName: string;
    unitNumber: string;
    endDate: string;
    daysRemaining: number;
  }): Promise<boolean> {
    const subject = `Lease Renewal Reminder (${params.daysRemaining} days) — ${params.propertyName} Unit ${params.unitNumber}`;
    const text = [
      `Hello ${params.recipientName},`,
      '',
      `The lease for ${params.propertyName}, Unit ${params.unitNumber} is scheduled to end on ${params.endDate} (in ${params.daysRemaining} days).`,
      'Please contact property management regarding renewal options.',
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: `lease-reminder-${params.daysRemaining}d`,
    });
  }

  async sendLeaseTerminatedEmail(params: {
    to: string;
    tenantName: string;
    propertyName: string;
    unitNumber: string;
    terminationDate: string;
    reason: string;
    depositRefundFormatted: string;
  }): Promise<boolean> {
    const subject = `Lease Terminated — ${params.propertyName} Unit ${params.unitNumber}`;
    const text = [
      `Hello ${params.tenantName},`,
      '',
      `Your lease for ${params.propertyName}, Unit ${params.unitNumber} has been terminated effective ${params.terminationDate}.`,
      `Reason: ${params.reason}`,
      `Security Deposit Refund Amount: ${params.depositRefundFormatted}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'lease-terminated',
    });
  }

  async sendInvoiceIssuedEmail(params: {
    to: string;
    tenantName: string;
    invoiceNumber: string;
    dueDate: string;
    totalFormatted: string;
    balanceFormatted: string;
    type: string;
  }): Promise<boolean> {
    const subject = `Invoice ${params.invoiceNumber} Issued (${params.type})`;
    const text = [
      `Hello ${params.tenantName},`,
      '',
      `Invoice ${params.invoiceNumber} (${params.type}) has been issued.`,
      `Total Amount: ${params.totalFormatted}`,
      `Remaining Balance: ${params.balanceFormatted}`,
      `Due Date: ${params.dueDate}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'invoice-issued',
    });
  }

  async sendOverdueNoticeEmail(params: {
    to: string;
    recipientName: string;
    invoiceNumber: string;
    dueDate: string;
    lateFeeFormatted: string;
    balanceFormatted: string;
  }): Promise<boolean> {
    const subject = `Overdue Invoice Notice — ${params.invoiceNumber}`;
    const text = [
      `Hello ${params.recipientName},`,
      '',
      `Invoice ${params.invoiceNumber} (due ${params.dueDate}) is now OVERDUE.`,
      `Late Fee Applied: ${params.lateFeeFormatted}`,
      `Updated Balance Due: ${params.balanceFormatted}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'invoice-overdue',
    });
  }

  async sendPaymentReceiptEmail(params: {
    to: string;
    tenantName: string;
    receiptNumber: string;
    invoiceNumber: string;
    amountFormatted: string;
    remainingBalanceFormatted: string;
    paidAt: string;
  }): Promise<boolean> {
    const subject = `Payment Receipt ${params.receiptNumber} — ${params.invoiceNumber}`;
    const text = [
      `Hello ${params.tenantName},`,
      '',
      `Thank you! We received your payment for invoice ${params.invoiceNumber}.`,
      `Receipt Number: ${params.receiptNumber}`,
      `Amount Paid: ${params.amountFormatted}`,
      `Payment Date: ${params.paidAt}`,
      `Remaining Invoice Balance: ${params.remainingBalanceFormatted}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'payment-receipt',
    });
  }

  async sendWorkOrderCreatedEmail(params: {
    to: string;
    recipientName: string;
    workOrderNumber: string;
    title: string;
    priority: string;
    propertyName: string;
    unitNumber: string;
  }): Promise<boolean> {
    const isEmergency = params.priority === 'EMERGENCY';
    const prefix = isEmergency ? '[EMERGENCY] ' : '';
    const subject = `${prefix}New Work Order ${params.workOrderNumber} — ${params.propertyName} Unit ${params.unitNumber}`;
    const text = [
      `Hello ${params.recipientName},`,
      '',
      `A ${params.priority} priority work order has been submitted.`,
      `Number: ${params.workOrderNumber}`,
      `Property / Unit: ${params.propertyName} — Unit ${params.unitNumber}`,
      `Title: ${params.title}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: isEmergency ? 'work-order-created-emergency' : 'work-order-created',
    });
  }

  async sendWorkOrderAssignedEmail(params: {
    to: string;
    recipientName: string;
    workOrderNumber: string;
    title: string;
    propertyName: string;
    unitNumber: string;
    scheduledFor: string | null;
  }): Promise<boolean> {
    const subject = `Work Order Assigned ${params.workOrderNumber} — ${params.propertyName} Unit ${params.unitNumber}`;
    const text = [
      `Hello ${params.recipientName},`,
      '',
      `Work order ${params.workOrderNumber} ("${params.title}") has been assigned.`,
      `Property / Unit: ${params.propertyName} — Unit ${params.unitNumber}`,
      params.scheduledFor ? `Scheduled For: ${params.scheduledFor}` : 'Schedule: To be confirmed.',
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'work-order-assigned',
    });
  }

  async sendWorkOrderStatusEmail(params: {
    to: string;
    recipientName: string;
    workOrderNumber: string;
    title: string;
    status: string;
    note?: string;
  }): Promise<boolean> {
    const subject = `Work Order ${params.workOrderNumber} Update — ${params.status}`;
    const text = [
      `Hello ${params.recipientName},`,
      '',
      `Work order ${params.workOrderNumber} ("${params.title}") status is now ${params.status}.`,
      ...(params.note ? ['', params.note] : []),
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: `work-order-status-${params.status.toLowerCase()}`,
    });
  }

  async sendWorkOrderApprovalEmail(params: {
    to: string;
    ownerName: string;
    workOrderNumber: string;
    title: string;
    estimatedCostFormatted: string;
    isEmergencyBypass: boolean;
  }): Promise<boolean> {
    const subject = params.isEmergencyBypass
      ? `[EMERGENCY NOTICE] Work Order ${params.workOrderNumber} Bypassed Approval`
      : `Approval Required — Work Order ${params.workOrderNumber}`;
    const text = [
      `Hello ${params.ownerName},`,
      '',
      params.isEmergencyBypass
        ? `Emergency work order ${params.workOrderNumber} ("${params.title}") bypassed owner approval and may proceed immediately.`
        : `Work order ${params.workOrderNumber} ("${params.title}") exceeds your approval threshold and requires approval before starting.`,
      `Estimated Cost: ${params.estimatedCostFormatted}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: params.isEmergencyBypass ? 'work-order-emergency-owner' : 'work-order-approval',
    });
  }

  async sendWorkOrderEscalationEmail(params: {
    to: string;
    recipientName: string;
    workOrderNumber: string;
    title: string;
    reason: string;
  }): Promise<boolean> {
    const subject = `[SLA ALERT] Work Order ${params.workOrderNumber}`;
    const text = [
      `Hello ${params.recipientName},`,
      '',
      `Work order ${params.workOrderNumber} ("${params.title}") requires attention.`,
      `Reason: ${params.reason}`,
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'work-order-escalation',
    });
  }

  async sendOwnerStatementFinalizedEmail(params: {
    to: string;
    ownerName: string;
    statementNumber: string;
    periodStart: string;
    periodEnd: string;
    netPayoutFormatted: string;
  }): Promise<boolean> {
    const subject = `Owner Statement ${params.statementNumber} Finalized (${params.periodStart} to ${params.periodEnd})`;
    const text = [
      `Hello ${params.ownerName},`,
      '',
      `Your owner statement ${params.statementNumber} for ${params.periodStart} to ${params.periodEnd} has been finalized.`,
      `Net Payout: ${params.netPayoutFormatted}`,
      '',
      'You can view and download the statement PDF from your owner portal.',
    ].join('\n');

    return this.sendMail({
      to: params.to,
      subject,
      text,
      contextLabel: 'owner-statement-finalized',
    });
  }

  private async sendMail(params: {
    to: string;
    subject: string;
    text: string;
    contextLabel: string;
    maskedUrl?: string;
  }): Promise<boolean> {
    if (this.nodeEnv === 'development') {
      // Never log raw tokens or personal data beyond non-sensitive context; inspect full email in MailHog.
      const suffix = params.maskedUrl ? ` (link: ${params.maskedUrl})` : '';
      this.logger.log(`[DEV] Sending ${params.contextLabel} email${suffix}`);
    }

    if (this.nodeEnv === 'test') {
      return true;
    }

    try {
      await this.transporter.sendMail({
        from: this.fromAddress,
        to: params.to,
        subject: params.subject,
        text: params.text,
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown SMTP error';
      this.logger.error(`Failed to send ${params.contextLabel} email to ${params.to}: ${message}`);
      return false;
    }
  }
}
