import { ApiError, ApiErrorBody } from '@/lib/errors';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/+$/, '') || '/api/v1';

/**
 * Access token lives strictly IN MEMORY — never in localStorage or sessionStorage.
 */
let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let onSessionExpiredCallback: (() => void) | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function setOnSessionExpired(cb: (() => void) | null): void {
  onSessionExpiredCallback = cb;
}

/**
 * Performs a single-flight token refresh shared by all concurrent 401 responses.
 */
export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });
      if (!res.ok) {
        setAccessToken(null);
        return null;
      }
      const data = (await res.json()) as { accessToken?: string };
      const next = data.accessToken ?? null;
      setAccessToken(next);
      return next;
    } catch {
      setAccessToken(null);
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  skipAuthRefresh?: boolean;
}

async function rawFetch(path: string, options: RequestOptions = {}): Promise<Response> {
  const url = path.startsWith('http') ? path : `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  const headers = new Headers(options.headers);

  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (options.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.body);
  }

  const res = await fetch(url, {
    ...options,
    headers,
    body,
    credentials: 'include',
  });

  if (
    res.status === 401 &&
    !options.skipAuthRefresh &&
    !path.includes('/auth/login') &&
    !path.includes('/auth/refresh')
  ) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      return fetch(url, { ...options, headers, body, credentials: 'include' });
    }
    onSessionExpiredCallback?.();
  }

  return res;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const res = await rawFetch(path, options);

  if (!res.ok) {
    let errorBody: ApiErrorBody = {
      statusCode: res.status,
      error: res.statusText || 'Error',
      message: `Request failed with status ${res.status}.`,
    };
    try {
      const json = (await res.json()) as Partial<ApiErrorBody>;
      if (json && json.message) {
        errorBody = {
          statusCode: json.statusCode ?? res.status,
          error: json.error ?? res.statusText,
          message: json.message,
          path: json.path,
          timestamp: json.timestamp,
        };
      }
    } catch {
      // non-JSON error body
    }
    throw new ApiError(errorBody);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  return (await res.json()) as T;
}

/**
 * Authenticated blob download helper for PDF and CSV endpoints.
 */
export async function downloadFile(path: string, fallbackFilename: string): Promise<void> {
  const res = await rawFetch(path, { method: 'GET' });
  if (!res.ok) {
    throw new ApiError({
      statusCode: res.status,
      error: res.statusText,
      message: `Download failed (${res.status}).`,
    });
  }

  const blob = await res.blob();
  const disposition = res.headers.get('Content-Disposition');
  const match = disposition ? /filename="?([^";]+)"?/i.exec(disposition) : null;
  const filename = match?.[1] ?? fallbackFilename;

  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
