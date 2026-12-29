import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { apiRequest, setAccessToken } from './client';

let refreshCalls = 0;

const server = setupServer(
  http.post('/api/v1/auth/refresh', async () => {
    refreshCalls += 1;
    await new Promise((r) => setTimeout(r, 30));
    return HttpResponse.json({ accessToken: 'new-token' });
  }),
  http.get('/api/v1/protected-item', ({ request }) => {
    const auth = request.headers.get('Authorization');
    if (auth !== 'Bearer new-token') {
      return HttpResponse.json({ statusCode: 401, error: 'Unauthorized', message: 'Expired' }, { status: 401 });
    }
    return HttpResponse.json({ ok: true });
  }),
);

beforeAll(() => server.listen());
afterEach(() => {
  refreshCalls = 0;
  setAccessToken(null);
  server.resetHandlers();
});
afterAll(() => server.close());

describe('apiClient single-flight refresh', () => {
  it('triggers exactly ONE refresh when multiple concurrent requests receive 401', async () => {
    setAccessToken('expired-token');

    const results = await Promise.all([
      apiRequest<{ ok: boolean }>('/protected-item'),
      apiRequest<{ ok: boolean }>('/protected-item'),
      apiRequest<{ ok: boolean }>('/protected-item'),
    ]);

    expect(results).toEqual([{ ok: true }, { ok: true }, { ok: true }]);
    expect(refreshCalls).toBe(1);
  });
});
