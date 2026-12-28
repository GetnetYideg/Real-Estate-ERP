import { ConfigService } from '@nestjs/config';
import * as zlib from 'zlib';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { ReportPdfService } from './report-pdf.service';

function extractText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const pieces = [raw];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1');
      const tj = /\[([\s\S]*?)\]\s*TJ/g;
      let t: RegExpExecArray | null;
      while ((t = tj.exec(inflated)) !== null) {
        const hex = /<([0-9a-fA-F]+)>/g;
        let h: RegExpExecArray | null;
        let line = '';
        while ((h = hex.exec(t[1])) !== null) {
          line += Buffer.from(h[1], 'hex').toString('latin1');
        }
        if (line) pieces.push(line);
      }
    } catch {
      // ignore non-flate stream
    }
  }
  return pieces.join('\n');
}

describe('ReportPdfService', () => {
  const svc = new ReportPdfService(
    { get: () => ({ companyName: 'Apex ERP', locale: 'en-US' }) } as unknown as ConfigService,
    {
      getSettings: () => Promise.resolve({ currency: 'USD' }),
    } as unknown as BillingSettingsService,
  );

  it('generates rent-roll, owner-summary, and arrears PDFs with key text', async () => {
    const rr = await svc.generateRentRollPdf('2026-12-28', [
      {
        propertyName: 'Oakwood',
        unitNumber: '101',
        status: 'OCCUPIED',
        tenantName: 'Maya Patel',
        rentAmount: 145000,
        balance: 0,
      },
    ]);
    expect(extractText(rr)).toContain('Maya Patel');

    const os = await svc.generateOwnerSummaryPdf({
      ownerName: 'Elena Owner',
      from: '2026-01-01',
      to: '2026-12-31',
      grossRentCollected: 200000,
      managementFees: 20000,
      ownerLateFees: 0,
      expensesDeducted: 30000,
      netStatementsTotal: 150000,
      totalPayoutsReceived: 150000,
    });
    expect(extractText(os)).toContain('Elena Owner');
    expect(extractText(os)).toContain('1,500.00');

    const ar = await svc.generateArrearsPdf(
      '2026-12-28',
      { current: 0, days1To30: 50000, days31To60: 0, days61To90: 0, days90Plus: 0, total: 50000 },
      [
        {
          tenantName: 'Liam Carter',
          buckets: {
            current: 0,
            days1To30: 50000,
            days31To60: 0,
            days61To90: 0,
            days90Plus: 0,
            total: 50000,
          },
        },
      ],
    );
    expect(extractText(ar)).toContain('Liam Carter');
  });
});
