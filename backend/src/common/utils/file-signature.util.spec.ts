import {
  detectAllowedFileType,
  getAllowedMimeForExtension,
  sanitizeDisplayFilename,
} from './file-signature.util';

describe('file-signature.util', () => {
  it('detects valid PDF, PNG, JPEG, and WebP magic bytes', () => {
    const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n', 'ascii');
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const webp = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP', 'ascii'),
      Buffer.from('VP8 ', 'ascii'),
    ]);

    expect(detectAllowedFileType(pdf)).toEqual({ extension: 'pdf', mimeType: 'application/pdf' });
    expect(detectAllowedFileType(png)).toEqual({ extension: 'png', mimeType: 'image/png' });
    expect(detectAllowedFileType(jpg)).toEqual({ extension: 'jpg', mimeType: 'image/jpeg' });
    expect(detectAllowedFileType(webp)).toEqual({ extension: 'webp', mimeType: 'image/webp' });
  });

  it('rejects disguised or unsupported content (e.g. text/HTML renamed to .pdf)', () => {
    const fakePdf = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
    expect(detectAllowedFileType(fakePdf)).toBeNull();
    expect(getAllowedMimeForExtension('evil.exe')).toBeNull();
  });

  it('sanitizes filenames for safe Content-Disposition headers', () => {
    expect(sanitizeDisplayFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeDisplayFilename('lease "draft"\r\n.pdf')).toBe('lease _draft___.pdf');
  });
});
