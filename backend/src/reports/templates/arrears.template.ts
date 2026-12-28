import PDFDocument from 'pdfkit';
import { formatMoneyMinorUnits } from '../../common/utils/date.util';
import { AgingBuckets } from '../../billing/billing-reports.service';

export function renderArrearsPdf(params: {
  companyName: string;
  currency: string;
  locale: string;
  asOf: string;
  totals: AgingBuckets;
  tenants: Array<{ tenantName: string; buckets: AgingBuckets }>;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fmt = (c: number) => formatMoneyMinorUnits(c, params.currency, params.locale);
    doc.fontSize(16).text(params.companyName);
    doc.fontSize(12).text(`ARREARS AGING REPORT — As of ${params.asOf}`);
    doc.moveDown(0.5);
    doc.fontSize(9);
    doc.text(
      `Total: ${fmt(params.totals.total)} (1-30: ${fmt(params.totals.days1To30)}, 31-60: ${fmt(params.totals.days31To60)}, 61-90: ${fmt(params.totals.days61To90)}, 90+: ${fmt(params.totals.days90Plus)})`,
    );
    doc.moveDown(0.5);

    for (const t of params.tenants) {
      doc.text(
        `${t.tenantName} | Total: ${fmt(t.buckets.total)} | 1-30: ${fmt(t.buckets.days1To30)} | 31-60: ${fmt(t.buckets.days31To60)} | 61-90: ${fmt(t.buckets.days61To90)} | 90+: ${fmt(t.buckets.days90Plus)}`,
      );
    }

    doc.end();
  });
}
