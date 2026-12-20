import { Role, UserStatus } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  role: Role;
  iat?: number;
  exp?: number;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: Role;
  status: UserStatus;
}

export interface RequestMeta {
  ipAddress?: string;
  userAgent?: string;
}
