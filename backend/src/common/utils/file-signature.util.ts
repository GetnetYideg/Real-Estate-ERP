import * as path from 'path';

export interface DetectedFileType {
  extension: 'pdf' | 'jpg' | 'png' | 'webp';
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp';
}

const ALLOWED_EXTENSION_TO_MIME: Record<string, DetectedFileType['mimeType']> = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/**
 * Detects real file format from magic bytes (file header signature).
 * Only pdf, jpg, png, and webp are permitted.
 */
export function detectAllowedFileType(buffer: Buffer): DetectedFileType | null {
  if (!buffer || buffer.length < 4) {
    return null;
  }

  // PDF: %PDF- (25 50 44 46 2D)
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return { extension: 'pdf', mimeType: 'application/pdf' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { extension: 'png', mimeType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: 'jpg', mimeType: 'image/jpeg' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { extension: 'webp', mimeType: 'image/webp' };
  }

  return null;
}

export function getAllowedMimeForExtension(
  originalName: string,
): DetectedFileType['mimeType'] | null {
  const ext = path.extname(originalName).toLowerCase();
  return ALLOWED_EXTENSION_TO_MIME[ext] ?? null;
}

export function sanitizeDisplayFilename(originalName: string): string {
  const base = path.basename(originalName || 'document');
  // Strip control characters, quotes, and path-like separators for Content-Disposition safety.
  const cleaned = base
    .replace(/[^\w.\- ()]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 150) : 'document';
}
