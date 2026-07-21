import { asciiDigitValidationMessage, containsNonAsciiDigits } from '@/shared/lib/ascii-digits';
import { supabase } from '@/shared/lib/supabase';

export class HttpError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

const requestTimeoutMs = 15_000;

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
    const send = (token: string) => fetch(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
          ...init.headers,
        },
      });
    let response = await send(accessToken);
    if (response.status === 401) {
      const { data, error } = await supabase.auth.refreshSession();
      const refreshedToken = data.session?.access_token;
      if (!error && refreshedToken) response = await send(refreshedToken);
    }
    const body = await response.json().catch(() => null) as (T & { error?: string; issues?: Array<{ detail?: string }> }) | null;
    if (!response.ok || body === null) {
      throw new HttpError(body?.issues?.[0]?.detail ?? body?.error ?? `Request failed with status ${response.status}`, response.status);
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
