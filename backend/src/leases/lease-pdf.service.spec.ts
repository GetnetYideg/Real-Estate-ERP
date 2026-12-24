import { ConfigService } from '@nestjs/config';
import { LeaseStatus } from '@prisma/client';
import * as zlib from 'zlib';
import { parseCalendarDate } from '../common/utils/date.util';
import { LeasePdfService } from './lease-pdf.service';
import { LeaseView } from './leases.select';

function decodePdfTjStrings(content: string): string {
  const lines: string[] = [];
  const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
  let match: RegExpExecArray | null;
  while ((match = tjArrayRegex.exec(content)) !== null) {
    const hexRegex = /<([0-9a-fA-F]+)>/g;
    let hexMatch: RegExpExecArray | null;
    let decoded = '';
    while ((hexMatch = hexRegex.exec(match[1])) !== null) {
      decoded += Buffer.from(hexMatch[1], 'hex').toString('latin1');
    }
    if (decoded) lines.push(decoded);
  }
  return lines.join('\n');
}

function extractReadableTextFromPdf(pdf: Buffer): string {
  const raw = pdf.toString('latin1');
  const pieces: string[] = [raw, decodePdfTjStrings(raw)];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    try {
      const inflated = zlib.inflateSync(Buffer.from(match[1], 'latin1')).toString('latin1');
      pieces.push(inflated, decodePdfTjStrings(inflated));
    } catch {
      // Uncompressed stream; already included in raw.
    }
  }
  return pieces.join('\n');
}

describe('LeasePdfService', () => {
  const configMock = {
    get: jest.fn().mockReturnValue({
      companyName: 'Horizon Property Group',
      locale: 'en-US',
    }),
  };

  it('generates a valid PDF containing company, owner, tenant, unit, and formatted money', async () => {
    const service = new LeasePdfService(configMock as unknown as ConfigService);
    const lease = {
      id: 'lease-abc-1234',
      status: LeaseStatus.ACTIVE,
      startDate: parseCalendarDate('2027-01-01'),
      endDate: parseCalendarDate('2027-12-31'),
      rentAmount: 185000,
      depositAmount: 185000,
      billingDay: 1,
      currency: 'USD',
      terms: 'No pets without prior written approval.',
      unit: {
        unitNumber: '304B',
        property: {
          name: 'Oakwood Residences',
          addressLine: '240 Oakwood Dr',
          city: 'Austin',
          region: 'TX',
          country: 'US',
          owner: {
            name: 'Harborview Holdings LLC',
            phone: '+15550200001',
            user: { email: 'owner@example.com' },
          },
        },
      },
      tenant: {
        name: 'Maya Patel',
        phone: '+15550300001',
        user: { email: 'maya@example.com' },
      },
    } as unknown as LeaseView;

    const pdf = await service.generate(lease, { compress: false });

    expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
    const text = extractReadableTextFromPdf(pdf);
    // Verify PDFKit encoded strings appear (literal or hex-safe substrings via uncompressed stream).
    expect(text).toContain('Maya Patel');
    expect(text).toContain('304B');
    expect(text).toContain('Horizon Property Group');
    expect(text).toContain('$1,850.00');
  });
});
