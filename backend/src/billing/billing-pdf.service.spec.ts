import { ConfigService } from '@nestjs/config';
import {
  InvoiceLineType,
  InvoiceStatus,
  InvoiceType,
  PaymentMethod,
  PaymentStatus,
} from '@prisma/client';
import * as zlib from 'zlib';
import { parseCalendarDate } from '../common/utils/date.util';
import { BillingPdfService } from './billing-pdf.service';
import { InvoiceView, PaymentView } from './billing.select';

function decodePdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const pieces: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    let body = match[1];
    try {
      body = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
    } catch {
      // Uncompressed stream.
    }
    const tjRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let tj: RegExpExecArray | null;
    while ((tj = tjRegex.exec(body)) !== null) {
      const hexRegex = /<([0-9a-fA-F]+)>/g;
      let hex: RegExpExecArray | null;
      let decoded = '';
      while ((hex = hexRegex.exec(tj[1])) !== null) {
        decoded += Buffer.from(hex[1], 'hex').toString('latin1');
      }
      if (decoded) pieces.push(decoded);
    }
  }
  return pieces.join('\n');
}

describe('BillingPdfService', () => {
  const configMock = {
    get: jest.fn(() => ({ companyName: 'Apex Real Estate', locale: 'en-US' })),
  };
  const service = new BillingPdfService(configMock as unknown as ConfigService);

  it('generates an invoice PDF containing invoice number, lines, and formatted totals', async () => {
    const invoice = {
      id: 'inv-1',
      invoiceNumber: 'INV-2027-000042',
      status: InvoiceStatus.OVERDUE,
      type: InvoiceType.RENT,
      issueDate: parseCalendarDate('2027-01-01'),
      dueDate: parseCalendarDate('2027-01-05'),
      periodStart: parseCalendarDate('2027-01-01'),
      periodEnd: parseCalendarDate('2027-01-31'),
      totalAmount: 190000,
      paidAmount: 0,
      balance: 190000,
      notes: null,
      lines: [
        { description: 'Monthly rent', type: InvoiceLineType.RENT, amount: 185000 },
        { description: 'Late fee (flat)', type: InvoiceLineType.LATE_FEE, amount: 5000 },
      ],
      lease: {
        currency: 'USD',
        unit: {
          unitNumber: '205',
          property: {
            name: 'Cedar Towers',
            addressLine: '10 Main St',
            city: 'Austin',
            region: 'TX',
            country: 'US',
          },
        },
        tenant: { name: 'Maya Patel', user: { email: 'maya@example.com' } },
      },
    } as unknown as InvoiceView;

    const pdf = await service.generateInvoicePdf(invoice);
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const text = decodePdfText(pdf);
    expect(text).toContain('INV-2027-000042');
    expect(text).toContain('$1,900.00');
    expect(text).toContain('Maya Patel');
  });

  it('generates a receipt PDF containing receipt number and amount', async () => {
    const payment = {
      id: 'pay-1',
      receiptNumber: 'RCP-2027-000009',
      amount: 185000,
      method: PaymentMethod.BANK_TRANSFER,
      reference: 'WIRE-999',
      paidAt: parseCalendarDate('2027-01-03'),
      status: PaymentStatus.COMPLETED,
      invoice: {
        invoiceNumber: 'INV-2027-000042',
        balance: 0,
        lease: {
          currency: 'USD',
          unit: { unitNumber: '205', property: { name: 'Cedar Towers' } },
        },
      },
      tenant: { name: 'Maya Patel', user: { email: 'maya@example.com' } },
    } as unknown as PaymentView;

    const pdf = await service.generateReceiptPdf(payment);
    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const text = decodePdfText(pdf);
    expect(text).toContain('RCP-2027-000009');
    expect(text).toContain('$1,850.00');
  });
});
