import PDFDocument from 'pdfkit';
import { formatCalendarDate, formatMoneyMinorUnits } from '../../common/utils/date.util';
import { OwnerStatementView } from '../owner-statements.service';

export interface OwnerStatementPdfInput {
  companyName: string;
  currency: string;
  locale: string;
  statement: OwnerStatementView;
}

export function renderOwnerStatementPdf(input: OwnerStatementPdfInput): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const { statement, companyName, currency, locale } = input;
    const fmt = (cents: number) => formatMoneyMinorUnits(cents, currency, locale);

    doc.fontSize(18).text(companyName, { align: 'left' });
    doc.fontSize(13).fillColor('#333333').text('OWNER STATEMENT', { align: 'left' });
    doc.moveDown(0.5);

    doc.fontSize(10).fillColor('#000000');
    doc.text(`Statement #: ${statement.statementNumber}`);
    doc.text(`Owner: ${statement.owner.name}`);
    doc.text(
      `Period: ${formatCalendarDate(statement.periodStart)} to ${formatCalendarDate(statement.periodEnd)}`,
    );
    doc.text(`Status: ${statement.status}`);
    doc.moveDown();

    doc.fontSize(12).text('Statement Lines', { underline: true });
    doc.moveDown(0.4);
    doc.fontSize(9);

    for (const line of statement.lines) {
      const propLabel = line.property ? `[${line.property.name}] ` : '';
      const dateLabel = formatCalendarDate(line.date);
      doc.text(
        `${dateLabel}  ${line.type.padEnd(15)} ${propLabel}${line.description}  ${fmt(line.amount)}`,
      );
    }

    doc.moveDown();
    doc.fontSize(12).text('Summary', { underline: true });
    doc.moveDown(0.3);
    doc.fontSize(10);
    doc.text(`Gross Rent: ${fmt(statement.grossRent)}`);
    doc.text(`Late Fees: ${fmt(statement.lateFees)}`);
    doc.text(`Management Fee: -${fmt(statement.managementFee)}`);
    doc.text(`Expenses Deducted: -${fmt(statement.expensesDeducted)}`);
    if (statement.adjustments !== 0) {
      doc.text(`Adjustments: ${fmt(statement.adjustments)}`);
    }
    if (statement.carriedForwardIn !== 0) {
      doc.text(`Carried Forward In: ${fmt(statement.carriedForwardIn)}`);
    }
    doc.moveDown(0.3);
    doc.fontSize(12).text(`Net Payout: ${fmt(statement.netPayout)}`);
    if (statement.carriedForwardOut !== 0) {
      doc.fontSize(10).text(`Carried Forward Out: ${fmt(statement.carriedForwardOut)}`);
    }

    if (statement.payouts.length > 0) {
      doc.moveDown();
      doc.fontSize(12).text('Payout History', { underline: true });
      doc.moveDown(0.3);
      doc.fontSize(9);
      for (const p of statement.payouts) {
        doc.text(
          `${formatCalendarDate(p.paidAt)}  ${p.payoutNumber}  ${p.method}  ${fmt(p.amount)}  [${p.status}]`,
        );
      }
    }

    doc.end();
  });
}
