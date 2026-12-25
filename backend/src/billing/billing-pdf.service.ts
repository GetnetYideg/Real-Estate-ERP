import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import PDFDocument from 'pdfkit';
import { formatDisplayDate, formatMoneyMinorUnits } from '../common/utils/date.util';
import { AppConfig } from '../config/configuration';
import { InvoiceView, PaymentView } from './billing.select';
import {
  buildInvoicePdfSections,
  buildReceiptPdfSections,
  buildStatementPdfSections,
  PdfSection,
  StatementEntry,
} from './templates/billing-documents.template';

export interface TenantStatementPayload {
  tenant: { id: string; name: string; email: string };
  fromDate: string;
  toDate: string;
  currency: string;
  openingBalance: number;
  closingBalance: number;
  availableCredit: number;
  transactions: Array<{
    date: string;
    type: 'INVOICE' | 'PAYMENT';
    reference: string;
    description: string;
    chargeAmount: number;
    paymentAmount: number;
    runningBalance: number;
  }>;
}

@Injectable()
export class BillingPdfService {
  private readonly companyName: string;
  private readonly locale: string;

  constructor(private readonly configService: ConfigService) {
    const app = this.configService.get<AppConfig['app']>('app');
    this.companyName = app?.companyName ?? 'Real Estate Management ERP';
    this.locale = app?.locale ?? 'en-US';
  }

  async generateInvoicePdf(invoice: InvoiceView): Promise<Buffer> {
    const property = invoice.lease.unit.property;
    const currency = invoice.lease.currency;
    const sections = buildInvoicePdfSections({
      companyName: this.companyName,
      invoiceNumber: invoice.invoiceNumber,
      status: invoice.status,
      type: invoice.type,
      issueDate: formatDisplayDate(invoice.issueDate, this.locale),
      dueDate: formatDisplayDate(invoice.dueDate, this.locale),
      periodStart: formatDisplayDate(invoice.periodStart, this.locale),
      periodEnd: formatDisplayDate(invoice.periodEnd, this.locale),
      tenantName: invoice.lease.tenant.name,
      tenantEmail: invoice.lease.tenant.user.email,
      propertyName: property.name,
      propertyAddress: [property.addressLine, property.city, property.region, property.country]
        .filter(Boolean)
        .join(', '),
      unitNumber: invoice.lease.unit.unitNumber,
      currency,
      lines: invoice.lines.map((line) => ({
        description: line.description,
        type: line.type,
        amountFormatted: formatMoneyMinorUnits(line.amount, currency, this.locale),
      })),
      totalFormatted: formatMoneyMinorUnits(invoice.totalAmount, currency, this.locale),
      paidFormatted: formatMoneyMinorUnits(invoice.paidAmount, currency, this.locale),
      balanceFormatted: formatMoneyMinorUnits(invoice.balance, currency, this.locale),
      notes: invoice.notes ?? '',
    });

    return this.renderPdf(`Invoice ${invoice.invoiceNumber}`, 'INVOICE', sections);
  }

  async generateReceiptPdf(payment: PaymentView): Promise<Buffer> {
    const currency = payment.invoice.lease.currency;
    const sections = buildReceiptPdfSections({
      companyName: this.companyName,
      receiptNumber: payment.receiptNumber,
      invoiceNumber: payment.invoice.invoiceNumber,
      paymentStatus: payment.status,
      tenantName: payment.tenant.name,
      tenantEmail: payment.tenant.user.email,
      propertyName: payment.invoice.lease.unit.property.name,
      unitNumber: payment.invoice.lease.unit.unitNumber,
      method: payment.method,
      reference: payment.reference ?? '',
      paidAt: formatDisplayDate(payment.paidAt, this.locale),
      amountFormatted: formatMoneyMinorUnits(payment.amount, currency, this.locale),
      remainingBalanceFormatted: formatMoneyMinorUnits(
        payment.invoice.balance,
        currency,
        this.locale,
      ),
      currency,
    });

    return this.renderPdf(`Receipt ${payment.receiptNumber}`, 'PAYMENT RECEIPT', sections);
  }

  async generateStatementPdf(statement: TenantStatementPayload): Promise<Buffer> {
    const entries: StatementEntry[] = statement.transactions.map((t) => ({
      date: t.date,
      type: t.type,
      reference: t.reference,
      description: t.description,
      chargeFormatted:
        t.chargeAmount > 0
          ? formatMoneyMinorUnits(t.chargeAmount, statement.currency, this.locale)
          : '-',
      paymentFormatted:
        t.paymentAmount > 0
          ? formatMoneyMinorUnits(t.paymentAmount, statement.currency, this.locale)
          : '-',
      runningBalanceFormatted: formatMoneyMinorUnits(
        t.runningBalance,
        statement.currency,
        this.locale,
      ),
    }));

    const sections = buildStatementPdfSections({
      companyName: this.companyName,
      tenantName: statement.tenant.name,
      tenantEmail: statement.tenant.email,
      fromDate: statement.fromDate,
      toDate: statement.toDate,
      currency: statement.currency,
      openingBalanceFormatted: formatMoneyMinorUnits(
        statement.openingBalance,
        statement.currency,
        this.locale,
      ),
      closingBalanceFormatted: formatMoneyMinorUnits(
        statement.closingBalance,
        statement.currency,
        this.locale,
      ),
      availableCreditFormatted: formatMoneyMinorUnits(
        statement.availableCredit,
        statement.currency,
        this.locale,
      ),
      entries,
    });

    return this.renderPdf(
      `Statement ${statement.fromDate} to ${statement.toDate}`,
      'TENANT STATEMENT',
      sections,
    );
  }

  private renderPdf(title: string, subtitle: string, sections: PdfSection[]): Promise<Buffer> {
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({
        size: 'LETTER',
        margin: 50,
        info: {
          Title: title,
          Author: this.companyName,
        },
      });

      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', (error: Error) => reject(error));

      doc.fontSize(18).font('Helvetica-Bold').text(this.companyName, { align: 'center' });
      doc.moveDown(0.2);
      doc.fontSize(13).font('Helvetica').text(subtitle, { align: 'center' });
      doc.moveDown(1);

      for (const section of sections) {
        doc.fontSize(12).font('Helvetica-Bold').text(section.heading);
        doc.moveDown(0.3);
        doc.fontSize(10).font('Helvetica');
        for (const line of section.lines) {
          doc.text(line);
          doc.moveDown(0.2);
        }
        doc.moveDown(0.6);
      }

      doc.end();
    });
  }
}
