import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

/**
 * Concurrency-safe, gap-tolerant human-readable numbering backed by PostgreSQL sequences.
 */
@Injectable()
export class NumberSequenceService {
  async nextInvoiceNumber(
    tx: Prisma.TransactionClient,
    prefix: string,
    year: number,
  ): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('invoice_number_seq') AS nextval
    `;
    const seq = rows[0]?.nextval ?? 1n;
    return `${prefix}-${year}-${seq.toString().padStart(6, '0')}`;
  }

  async nextReceiptNumber(
    tx: Prisma.TransactionClient,
    prefix: string,
    year: number,
  ): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('receipt_number_seq') AS nextval
    `;
    const seq = rows[0]?.nextval ?? 1n;
    return `${prefix}-${year}-${seq.toString().padStart(6, '0')}`;
  }

  async nextWorkOrderNumber(tx: Prisma.TransactionClient, year: number): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('work_order_number_seq') AS nextval
    `;
    const seq = rows[0]?.nextval ?? 1n;
    return `WO-${year}-${seq.toString().padStart(6, '0')}`;
  }

  async nextJournalEntryNumber(tx: Prisma.TransactionClient, year: number): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('journal_entry_number_seq') AS nextval
    `;
    const seq = rows[0]?.nextval ?? 1n;
    return `JE-${year}-${seq.toString().padStart(6, '0')}`;
  }

  async nextOwnerStatementNumber(tx: Prisma.TransactionClient, year: number): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('owner_statement_number_seq') AS nextval
    `;
    const seq = rows[0]?.nextval ?? 1n;
    return `STMT-${year}-${seq.toString().padStart(6, '0')}`;
  }

  async nextPayoutNumber(tx: Prisma.TransactionClient, year: number): Promise<string> {
    const rows = await tx.$queryRaw<Array<{ nextval: bigint }>>`
      SELECT nextval('payout_number_seq') AS nextval
    `;
    const seq = rows[0]?.nextval ?? 1n;
    return `PAY-${year}-${seq.toString().padStart(6, '0')}`;
  }
}
