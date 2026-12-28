import PDFDocument from 'pdfkit';
import { formatMoneyMinorUnits } from '../../common/utils/date.util';

export function renderOwnerSummaryPdf(params: {
  companyName: string;
  currency: string;
  locale: string;
  summary: {
    ownerName: string;
    from: string;
    to: string;
    grossRentCollected: number;
    managementFees: number;
    ownerLateFees: number;
    expensesDeducted: number;
    netStatementsTotal: number;
    totalPayoutsReceived: number;
  };
}): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fmt = (c: number) => formatMoneyMinorUnits(c, params.currency, params.locale);
    const s = params.summary;

    doc.fontSize(16).text(params.companyName);
    doc.fontSize(12).text('OWNER PORTFOLIO SUMMARY');
    doc.moveDown(0.5);
    doc.fontSize(10);
    doc.text(`Owner: ${s.ownerName}`);
    doc.text(`Period: ${s.from} to ${s.to}`);
    doc.moveDown(0.5);
    doc.text(`Gross Rent Collected: ${fmt(s.grossRentCollected)}`);
    doc.text(`Owner Late Fees: ${fmt(s.ownerLateFees)}`);
    doc.text(`Management Fees: -${fmt(s.managementFees)}`);
    doc.text(`Expenses Deducted: -${fmt(s.expensesDeducted)}`);
    doc.text(`Net Statements Total: ${fmt(s.netStatementsTotal)}`);
    doc.text(`Total Payouts Received: ${fmt(s.totalPayoutsReceived)}`);

    doc.end();
  });
}
