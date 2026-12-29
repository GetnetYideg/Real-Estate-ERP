import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  path?: string;
  timestamp?: string;
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly errorType: string;
  readonly messages: string[];

  constructor(body: ApiErrorBody) {
    const messages = Array.isArray(body.message) ? body.message : [body.message];
    super(messages.join('. '));
    this.name = 'ApiError';
    this.statusCode = body.statusCode;
    this.errorType = body.error;
    this.messages = messages;
  }
}

/**
 * Maps backend validation messages (400/409) onto matching React Hook Form fields.
 * Returns any unmapped messages so callers can show them in a banner or toast.
 */
export function applyApiErrorsToForm<T extends FieldValues>(
  error: unknown,
  knownFields: readonly Path<T>[],
  setError: UseFormSetError<T>,
): string[] {
  if (!(error instanceof ApiError)) {
    return [error instanceof Error ? error.message : 'An unexpected error occurred.'];
  }

  const unmapped: string[] = [];
  for (const msg of error.messages) {
    const matched = knownFields.find((field) => {
      const f = String(field).toLowerCase();
      return msg.toLowerCase().startsWith(`${f} `) || msg.toLowerCase().includes(`${f} must`);
    });
    if (matched) {
      setError(matched, { type: 'server', message: msg });
    } else {
      unmapped.push(msg);
    }
  }
  return unmapped;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) return error.messages.join(' ');
  if (error instanceof Error) return error.message;
  return 'An unexpected error occurred.';
}
