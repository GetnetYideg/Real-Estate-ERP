import { ConfigService } from '@nestjs/config';
import { DashboardCacheService } from './dashboard-cache.service';

describe('DashboardCacheService', () => {
  it('isolates cached payloads strictly by scoped key and expires after TTL', () => {
    const cache = new DashboardCacheService({
      get: () => undefined,
    } as unknown as ConfigService);

    const kOwner1 = cache.buildScopedKey({
      endpoint: 'summary',
      role: 'OWNER',
      userId: 'u-1',
      ownerId: 'o-1',
      asOf: '2026-12-28',
    });
    const kOwner2 = cache.buildScopedKey({
      endpoint: 'summary',
      role: 'OWNER',
      userId: 'u-2',
      ownerId: 'o-2',
      asOf: '2026-12-28',
    });

    cache.set(kOwner1, { rent: 1000 }, 5000, 1000);
    cache.set(kOwner2, { rent: 9999 }, 5000, 1000);

    expect(cache.get(kOwner1, 2000)).toEqual({ rent: 1000 });
    expect(cache.get(kOwner2, 2000)).toEqual({ rent: 9999 });
    expect(cache.get(kOwner1, 6001)).toBeUndefined();
  });
});
