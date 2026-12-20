import { Request } from 'express';
import { RequestMeta } from '../types/auth.types';

export function extractRequestMeta(req: Request): RequestMeta {
  const userAgentHeader = req.headers['user-agent'];
  return {
    ipAddress: req.ip,
    userAgent: typeof userAgentHeader === 'string' ? userAgentHeader : undefined,
  };
}
