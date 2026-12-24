export interface AppConfig {
  nodeEnv: string;
  port: number;
  appUrl: string;
  corsOrigins: string[];
  databaseUrl: string;
  jwt: {
    secret: string;
    expiresIn: string;
    refreshExpiresDays: number;
  };
  cookie: {
    name: string;
    secure: boolean;
  };
  tokens: {
    invitationExpiresHours: number;
    passwordResetExpiresMinutes: number;
  };
  throttle: {
    ttlMs: number;
    limit: number;
  };
  smtp: {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    pass: string;
    from: string;
  };
  storage: {
    path: string;
    maxUploadSizeBytes: number;
  };
  app: {
    companyName: string;
    timezone: string;
    locale: string;
    enableManualJobs: boolean;
  };
  leases: {
    maxFutureActivationDays: number;
    maxBackdatedTerminationDays: number;
  };
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') {
    return fallback;
  }
  return value.toLowerCase() === 'true';
}

function parseNumber(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const configuration = (): AppConfig => {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';

  const corsOrigins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  return {
    nodeEnv,
    port: parseNumber(process.env.PORT, 3000),
    appUrl: (process.env.APP_URL ?? 'http://localhost:5173').replace(/\/+$/, ''),
    corsOrigins,
    databaseUrl: process.env.DATABASE_URL ?? '',
    jwt: {
      secret: process.env.JWT_SECRET ?? '',
      expiresIn: process.env.JWT_EXPIRES_IN ?? '15m',
      refreshExpiresDays: parseNumber(process.env.JWT_REFRESH_EXPIRES_DAYS, 7),
    },
    cookie: {
      name: process.env.COOKIE_NAME ?? 'refresh_token',
      secure: parseBoolean(process.env.COOKIE_SECURE, isProduction),
    },
    tokens: {
      invitationExpiresHours: parseNumber(process.env.INVITATION_EXPIRES_HOURS, 48),
      passwordResetExpiresMinutes: parseNumber(process.env.PASSWORD_RESET_EXPIRES_MINUTES, 60),
    },
    throttle: {
      ttlMs: parseNumber(process.env.THROTTLE_TTL_MS, 60_000),
      limit: parseNumber(process.env.THROTTLE_LIMIT, 100),
    },
    smtp: {
      host: process.env.SMTP_HOST ?? 'localhost',
      port: parseNumber(process.env.SMTP_PORT, 1025),
      secure: parseBoolean(process.env.SMTP_SECURE, false),
      user: process.env.SMTP_USER ?? '',
      pass: process.env.SMTP_PASS ?? '',
      from: process.env.SMTP_FROM ?? 'Real Estate ERP <no-reply@realestate-erp.local>',
    },
    storage: {
      path: process.env.FILE_STORAGE_PATH ?? './uploads',
      maxUploadSizeBytes: parseNumber(process.env.MAX_UPLOAD_SIZE_BYTES, 10 * 1024 * 1024),
    },
    app: {
      companyName: process.env.COMPANY_NAME ?? 'Real Estate Management ERP',
      timezone: process.env.APP_TIMEZONE ?? 'UTC',
      locale: process.env.APP_LOCALE ?? 'en-US',
      enableManualJobs: parseBoolean(process.env.ENABLE_MANUAL_JOBS, !isProduction),
    },
    leases: {
      maxFutureActivationDays: parseNumber(process.env.LEASE_MAX_FUTURE_ACTIVATION_DAYS, 7),
      maxBackdatedTerminationDays: parseNumber(
        process.env.LEASE_MAX_BACKDATED_TERMINATION_DAYS,
        30,
      ),
    },
  };
};
