import { generateSecureToken, hashToken, maskUrlToken } from './crypto.util';

describe('crypto.util', () => {
  it('generates distinct high-entropy tokens', () => {
    const a = generateSecureToken(32);
    const b = generateSecureToken(32);
    expect(a).not.toEqual(b);
    expect(a.length).toBeGreaterThanOrEqual(42);
  });

  it('produces deterministic SHA-256 hex hashes', () => {
    const hash1 = hashToken('sample-token');
    const hash2 = hashToken('sample-token');
    expect(hash1).toEqual(hash2);
    expect(hash1).toHaveLength(64);
    expect(hash1).not.toContain('sample-token');
  });

  it('masks token query parameters in URLs', () => {
    expect(maskUrlToken('https://app.example.com/activate?token=secret123&foo=bar')).toBe(
      'https://app.example.com/activate?token=***&foo=bar',
    );
  });
});
