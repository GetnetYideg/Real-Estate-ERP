import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

/**
 * In-memory TTL cache for read-only dashboard analytics.
 * Callers MUST build keys containing full viewer scope (role, userId, ownerId,
 * propertyId, dates) so one user or owner can never read another's cached payload.
 */
@Injectable()
export class DashboardCacheService {
  private readonly store = new Map<string, CacheEntry>();
  private readonly defaultTtlMs: number;
  private readonly maxEntries = 500;

  constructor(configService: ConfigService) {
    const raw = Number(
      configService.get<string>('DASHBOARD_CACHE_TTL_MS') ?? process.env.DASHBOARD_CACHE_TTL_MS,
    );
    this.defaultTtlMs = Number.isFinite(raw) && raw > 0 ? raw : 60_000;
  }

  buildScopedKey(parts: Record<string, string | number | null | undefined>): string {
    return Object.keys(parts)
      .sort()
      .map((k) => `${k}=${parts[k] ?? ''}`)
      .join('|');
  }

  get<T>(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= nowMs) {
      this.store.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = this.defaultTtlMs, nowMs = Date.now()): void {
    if (this.store.size >= this.maxEntries && !this.store.has(key)) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, { value, expiresAt: nowMs + ttlMs });
  }

  clear(): void {
    this.store.clear();
  }
}
