import PDFDocument from 'pdfkit';
import { formatMoneyMinorUnits } from '../../common/utils/date.util';

export function renderRentRollPdf(params: {
  companyName: string;
  currency: string;
  locale: string;
  asOf: string;
  rows: Array<{
    propertyName: string;
    unitNumber: string;
    status: string;
    tenantName: string | null;
    rentAmount: number | null;
    balance: number;
  }>;
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 40, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fmt = (c: number) => formatMoneyMinorUnits(c, params.currency, params.locale);
    doc.fontSize(16).text(params.companyName);
    doc.fontSize(12).text(`RENT ROLL — As of ${params.asOf}`);
    doc.moveDown(0.5);
    doc.fontSize(8.5);

    for (const r of params.rows) {
      doc.text(
        `${r.propertyName} | Unit ${r.unitNumber} | ${r.status} | ${r.tenantName ?? 'Vacant'} | Rent: ${r.rentAmount !== null ? fmt(r.rentAmount) : '-'} | Bal: ${fmt(r.balance)}`,
      );
    }

    doc.end();
  });
}
