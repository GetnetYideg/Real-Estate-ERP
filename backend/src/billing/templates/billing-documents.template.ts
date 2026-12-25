export interface InvoicePdfTemplateData {
  companyName: string;
  invoiceNumber: string;
  status: string;
  type: string;
  issueDate: string;
  dueDate: string;
  periodStart: string;
  periodEnd: string;
  tenantName: string;
  tenantEmail: string;
  propertyName: string;
  propertyAddress: string;
  unitNumber: string;
  currency: string;
  lines: Array<{ description: string; type: string; amountFormatted: string }>;
  totalFormatted: string;
  paidFormatted: string;
  balanceFormatted: string;
  notes: string;
}

export interface ReceiptPdfTemplateData {
  companyName: string;
  receiptNumber: string;
  invoiceNumber: string;
  paymentStatus: string;
  tenantName: string;
  tenantEmail: string;
  propertyName: string;
  unitNumber: string;
  method: string;
  reference: string;
  paidAt: string;
  amountFormatted: string;
  remainingBalanceFormatted: string;
  currency: string;
}

export interface StatementEntry {
  date: string;
  type: 'INVOICE' | 'PAYMENT';
  reference: string;
  description: string;
  chargeFormatted: string;
  paymentFormatted: string;
  runningBalanceFormatted: string;
}

export interface StatementPdfTemplateData {
  companyName: string;
  tenantName: string;
  tenantEmail: string;
  fromDate: string;
  toDate: string;
  currency: string;
  openingBalanceFormatted: string;
  closingBalanceFormatted: string;
  availableCreditFormatted: string;
  entries: StatementEntry[];
}

export interface PdfSection {
  heading: string;
  lines: string[];
}

export function buildInvoicePdfSections(data: InvoicePdfTemplateData): PdfSection[] {
  const lineItems = data.lines.map(
    (line) => `[${line.type}] ${line.description}: ${line.amountFormatted}`,
  );
  return [
    {
      heading: 'Invoice Summary',
      lines: [
        `Invoice Number: ${data.invoiceNumber}`,
        `Type: ${data.type}`,
        `Status: ${data.status}`,
        `Issue Date: ${data.issueDate}`,
        `Due Date: ${data.dueDate}`,
        `Billing Period: ${data.periodStart} to ${data.periodEnd}`,
      ],
    },
    {
      heading: 'Billed To',
      lines: [
        `Tenant: ${data.tenantName}`,
        `Email: ${data.tenantEmail}`,
        `Property: ${data.propertyName} — Unit ${data.unitNumber}`,
        `Address: ${data.propertyAddress}`,
      ],
    },
    {
      heading: 'Line Items',
      lines: lineItems.length > 0 ? lineItems : ['No line items.'],
    },
    {
      heading: 'Totals',
      lines: [
        `Total Amount: ${data.totalFormatted} (${data.currency})`,
        `Paid Amount: ${data.paidFormatted} (${data.currency})`,
        `Balance Due: ${data.balanceFormatted} (${data.currency})`,
        ...(data.notes ? [`Notes: ${data.notes}`] : []),
      ],
    },
  ];
}

export function buildReceiptPdfSections(data: ReceiptPdfTemplateData): PdfSection[] {
  return [
    {
      heading: 'Payment Receipt',
      lines: [
        `Receipt Number: ${data.receiptNumber}`,
        `Payment Status: ${data.paymentStatus}`,
        `Invoice Number: ${data.invoiceNumber}`,
        `Payment Date: ${data.paidAt}`,
        `Method: ${data.method}`,
        ...(data.reference ? [`Reference: ${data.reference}`] : []),
      ],
    },
    {
      heading: 'Received From',
      lines: [
        `Tenant: ${data.tenantName}`,
        `Email: ${data.tenantEmail}`,
        `Property: ${data.propertyName} — Unit ${data.unitNumber}`,
      ],
    },
    {
      heading: 'Amount Summary',
      lines: [
        `Amount Paid: ${data.amountFormatted} (${data.currency})`,
        `Remaining Invoice Balance: ${data.remainingBalanceFormatted} (${data.currency})`,
      ],
    },
  ];
}

export function buildStatementPdfSections(data: StatementPdfTemplateData): PdfSection[] {
  const entryLines =
    data.entries.length > 0
      ? data.entries.map(
          (e) =>
            `${e.date} | ${e.type} | ${e.reference} | ${e.description} | Charge: ${e.chargeFormatted} | Paid: ${e.paymentFormatted} | Bal: ${e.runningBalanceFormatted}`,
        )
      : ['No transactions in the selected period.'];

  return [
    {
      heading: 'Account Statement',
      lines: [
        `Tenant: ${data.tenantName}`,
        `Email: ${data.tenantEmail}`,
        `Period: ${data.fromDate} to ${data.toDate}`,
        `Opening Balance: ${data.openingBalanceFormatted} (${data.currency})`,
        `Closing Balance: ${data.closingBalanceFormatted} (${data.currency})`,
        `Available Credit: ${data.availableCreditFormatted} (${data.currency})`,
      ],
    },
    {
      heading: 'Transactions',
      lines: entryLines,
    },
  ];
}
