import { configuration } from './configuration';
import { validateEnv } from './env.validation';

describe('configuration', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('uses safe defaults when optional env vars are unset', () => {
    delete process.env.NODE_ENV;
    delete process.env.PORT;
    delete process.env.COOKIE_SECURE;
    const cfg = configuration();
    expect(cfg.nodeEnv).toBe('development');
    expect(cfg.port).toBe(3000);
    expect(cfg.cookie.secure).toBe(false);
    expect(cfg.tokens.invitationExpiresHours).toBe(48);
    expect(cfg.jwt.expiresIn).toBe('15m');
    expect(cfg.jwt.refreshExpiresDays).toBe(7);
  });

  it('defaults cookie.secure to true in production', () => {
    process.env.NODE_ENV = 'production';
    delete process.env.COOKIE_SECURE;
    expect(configuration().cookie.secure).toBe(true);
  });

  it('rejects missing required variables outside test env', () => {
    expect(() => validateEnv({ NODE_ENV: 'development' })).toThrow(
      /Missing required environment variables/,
    );
  });

  it('rejects short JWT_SECRET in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://localhost:5432/db',
        JWT_SECRET: 'too-short',
      }),
    ).toThrow(/at least 32 characters/);
  });
});
