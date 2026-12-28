import { BadRequestException } from '@nestjs/common';
import { assertExportRowCap, createSafeCsvStream, escapeCsvCell, UTF8_BOM } from './csv.util';

async function readStream(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

describe('csv.util', () => {
  it('neutralizes formula injection on strings while preserving negative numbers', () => {
    expect(escapeCsvCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell('+1+1')).toBe("'+1+1");
    expect(escapeCsvCell('-cmd')).toBe("'-cmd");
    expect(escapeCsvCell('@IMPORT')).toBe("'@IMPORT");
    expect(escapeCsvCell('\tfoo')).toBe("'\tfoo");
    expect(escapeCsvCell('Fee, "Net"')).toBe('"Fee, ""Net"""');
    expect(escapeCsvCell(-30000)).toBe('-30000');
  });

  it('streams CSV with UTF-8 BOM and enforces row cap', async () => {
    const stream = createSafeCsvStream(
      ['name', 'amount'],
      [
        ['=EVIL()', 1000],
        ['Good', -500],
      ],
      10,
    );
    const csv = await readStream(stream);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv).toBe(`${UTF8_BOM}name,amount\r\n'=EVIL(),1000\r\nGood,-500\r\n`);

    const overCap = createSafeCsvStream(['n'], [[1], [2], [3]], 2);
    await expect(readStream(overCap)).rejects.toThrow(BadRequestException);
    expect(() => assertExportRowCap(5, 3)).toThrow(BadRequestException);
  });
});
