import { ConfigService } from '@nestjs/config';
import { OwnerStatementLineType, OwnerStatementStatus } from '@prisma/client';
import * as zlib from 'zlib';
import { BillingSettingsService } from '../billing/billing-settings.service';
import { OwnerStatementView } from './owner-statements.service';
import { StatementPdfService } from './statement-pdf.service';

function extractPdfText(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const pieces: string[] = [raw];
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
      // ignore non-flate streams
    }
  }
  return pieces.join('\n');
}

describe('StatementPdfService', () => {
  it('generates a PDF containing owner name, period, and net payout', async () => {
    const svc = new StatementPdfService(
      { get: () => ({ companyName: 'Apex ERP', locale: 'en-US' }) } as unknown as ConfigService,
      {
        getSettings: () => Promise.resolve({ currency: 'USD' }),
      } as unknown as BillingSettingsService,
    );

    const mockStmt = {
      id: 'st-1',
      statementNumber: 'STMT-2026-000001',
      ownerId: 'o-1',
      periodStart: new Date('2026-11-01'),
      periodEnd: new Date('2026-11-30'),
      status: OwnerStatementStatus.FINALIZED,
      grossRent: 145000,
      lateFees: 0,
      managementFee: 11600,
      expensesDeducted: 24500,
      adjustments: 0,
      carriedForwardIn: 0,
      netPayout: 108900,
      carriedForwardOut: 0,
      owner: { id: 'o-1', userId: 'ou-1', name: 'Marcus Vance', user: { email: 'm@example.com' } },
      lines: [
        {
          id: 'l-1',
          propertyId: 'p-1',
          type: OwnerStatementLineType.RENT,
          sourceType: 'PAYMENT',
          sourceId: 'pay-1',
          description: 'Rent payment RCP-1',
          amount: 145000,
          date: new Date('2026-11-05'),
          property: { id: 'p-1', name: 'Oakwood Residences' },
        },
      ],
      payouts: [],
    } as unknown as OwnerStatementView;

    const buf = await svc.generateOwnerStatementPdf(mockStmt);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const text = extractPdfText(buf);
    expect(text).toContain('Marcus Vance');
    expect(text).toContain('2026-11-01');
    expect(text).toContain('1,089.00');
  });
});
