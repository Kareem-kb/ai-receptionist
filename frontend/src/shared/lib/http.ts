import { asciiDigitValidationMessage, containsNonAsciiDigits } from '@/shared/lib/ascii-digits';
import { supabase } from '@/shared/lib/supabase';

export class HttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly requestId?: string;

  constructor(message: string, status: number, code?: string, requestId?: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

const requestTimeoutMs = 15_000;
type ErrorBody = {
  error?: string | {
    code?: string;
    message?: string;
    requestId?: string;
  };
  issues?: Array<{ detail?: string }>;
};

export async function requestJson<T>(
  url: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<T> {
  if (typeof init.body === 'string' && containsNonAsciiDigits(init.body)) {
    throw new HttpError(asciiDigitValidationMessage(), 400);
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), requestTimeoutMs);
  const abort = () => controller.abort();
  init.signal?.addEventListener('abort', abort, { once: true });
  if (init.signal?.aborted) controller.abort();

  try {
    const requestId = crypto.randomUUID();
    const send = (token: string) => fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Request-Id': requestId,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      });
    let response = await send(accessToken);
    if (response.status === 401) {
      const { data, error } = await supabase.auth.refreshSession();
      const refreshedToken = data.session?.access_token;
      if (!error && refreshedToken) response = await send(refreshedToken);
      // A retry that is still 401 means the session cannot be recovered. Without
      // signing out, onAuthStateChange never fires and the user is left in the
      // dashboard where every subsequent mutation fails.
      if (response.status === 401) await supabase.auth.signOut({ scope: 'local' });
    }
    const body = await response.json().catch(() => null) as (T & ErrorBody) | null;
    if (!response.ok || body === null) {
      const structuredError =
        body?.error && typeof body.error === 'object' ? body.error : undefined;
      const message =
        body?.issues?.[0]?.detail ??
        structuredError?.message ??
        (typeof body?.error === 'string' ? body.error : undefined) ??
        `Request failed with status ${response.status}`;
      throw new HttpError(
        message,
        response.status,
        structuredError?.code,
        structuredError?.requestId ?? response.headers.get('x-request-id') ?? undefined,
      );
    }
    return body;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new HttpError('The request timed out. Please try again.', 408);
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
    init.signal?.removeEventListener('abort', abort);
  }
}
