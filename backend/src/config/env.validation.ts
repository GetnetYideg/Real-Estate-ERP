export function validateEnv(config: Record<string, unknown>): Record<string, unknown> {
  const nodeEnv = typeof config.NODE_ENV === 'string' ? config.NODE_ENV : 'development';
  const requiredInAll = ['DATABASE_URL', 'JWT_SECRET'];

  if (nodeEnv !== 'test') {
    const missing = requiredInAll.filter((key) => {
      const val = config[key];
      return typeof val !== 'string' || val.trim() === '';
    });
    if (missing.length > 0) {
      throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }
  }

  if (typeof config.JWT_SECRET === 'string' && config.JWT_SECRET.trim().length > 0) {
    if (nodeEnv === 'production' && config.JWT_SECRET.trim().length < 32) {
      throw new Error('JWT_SECRET must be at least 32 characters in production');
    }
  }

  return config;
}
