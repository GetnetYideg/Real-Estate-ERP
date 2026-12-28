import { BadRequestException } from '@nestjs/common';
import { Readable } from 'stream';

export type CsvCellValue = string | number | boolean | null | undefined;

const FORMULA_INJECTION_REGEX = /^[=+\-@\t\r]/;
export const UTF8_BOM = '\uFEFF';

/**
 * Escapes a single CSV cell per RFC 4180 and neutralizes spreadsheet formula
 * injection for string values starting with =, +, -, @, tab, or CR.
 * Finite numbers (including negative integer cents) remain unprefixed so Excel
 * treats numeric columns as numbers.
 */
export function escapeCsvCell(value: CsvCellValue): string {
  if (value === null || value === undefined) {
    return '';
  }

  let str: string;
  if (typeof value === 'number') {
    str = Number.isFinite(value) ? String(value) : '';
  } else if (typeof value === 'boolean') {
    str = value ? 'true' : 'false';
  } else {
    str = FORMULA_INJECTION_REGEX.test(value) ? `'${value}` : value;
  }

  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatCsvRow(cells: readonly CsvCellValue[]): string {
  return cells.map(escapeCsvCell).join(',') + '\r\n';
}

/**
 * Builds a streaming UTF-8-with-BOM Readable stream from headers and row iterable
 * or async generator, enforcing a maximum row cap without buffering the whole CSV.
 */
export function createSafeCsvStream(
  headers: readonly string[],
  rows: Iterable<readonly CsvCellValue[]> | AsyncIterable<readonly CsvCellValue[]>,
  maxRows: number,
): Readable {
  return Readable.from(
    (async function* () {
      yield UTF8_BOM + formatCsvRow(headers);
      let count = 0;
      for await (const row of rows) {
        count += 1;
        if (count > maxRows) {
          throw new BadRequestException(
            `CSV export exceeds maximum row cap of ${maxRows}. Narrow your filters or date range.`,
          );
        }
        yield formatCsvRow(row);
      }
    })(),
  );
}

/**
 * Convenience validator for callers that know the total row count up front.
 */
export function assertExportRowCap(totalRows: number, maxRows: number): void {
  if (totalRows > maxRows) {
    throw new BadRequestException(
      `CSV export contains ${totalRows} rows, exceeding the maximum allowed cap of ${maxRows}. Narrow your filters or date range.`,
    );
  }
}
