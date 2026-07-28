import { afterEach, describe, expect, it, vi } from 'vitest';

const refreshSession = vi.hoisted(() => vi.fn());

vi.mock('./supabase', () => ({
  supabase: { auth: { refreshSession } },
}));

import { HttpError, requestJson } from './http';

describe('requestJson digit validation', () => {
  afterEach(() => {
    refreshSession.mockReset();
    vi.unstubAllGlobals();
  });

  it('rejects non-ASCII digits before sending a dashboard request', async () => {
    await expect(
      requestJson('/api/dashboard/catalog', 'token', {
        method: 'POST',
        body: JSON.stringify({ nameAr: 'خدمة ٢' }),
      })
    ).rejects.toMatchObject({ status: 400 } satisfies Partial<HttpError>);
  });

  it('refreshes an expired dashboard session and retries a request once', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Invalid or expired token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ users: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
    vi.stubGlobal('fetch', fetchMock);
    refreshSession.mockResolvedValue({
      data: { session: { access_token: 'refreshed-token' } },
      error: null,
    });

    await expect(requestJson('/api/dashboard/admin-users', 'expired-token')).resolves.toEqual({ users: [] });
    expect(refreshSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/dashboard/admin-users', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer refreshed-token' }),
    }));
  });

  it('reads structured backend errors and preserves the request ID', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        error: {
          code: 'conflict',
          message: 'The change conflicts with current data.',
          requestId: 'request-123',
        },
      }), {
        status: 409,
        headers: { 'Content-Type': 'application/json' },
      }),
    ));

    await expect(requestJson('/api/dashboard/catalog', 'token')).rejects.toMatchObject({
      status: 409,
      code: 'conflict',
      requestId: 'request-123',
      message: 'The change conflicts with current data.',
    } satisfies Partial<HttpError>);
  });
});
