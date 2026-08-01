import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { errorMiddleware, HttpError, requestContextMiddleware } from './error-middleware.js';

const responseDouble = () => {
  const response = {
    locals: {} as Record<string, unknown>,
    setHeader: vi.fn(),
    status: vi.fn(),
    json: vi.fn(),
  };
  response.status.mockReturnValue(response);
  return response;
};

describe('HTTP request correlation and final errors', () => {
  it('preserves a valid inbound correlation ID', () => {
    const request = {
      header: vi.fn().mockReturnValue('request-123'),
    } as unknown as Request;
    const response = responseDouble();
    const next = vi.fn();

    requestContextMiddleware(request, response as unknown as Response, next);

    expect(response.locals.requestId).toBe('request-123');
    expect(response.setHeader).toHaveBeenCalledWith('x-request-id', 'request-123');
    expect(next).toHaveBeenCalledOnce();
  });

  it.each([
    {
      error: new HttpError(400, 'invalid_message', 'A message is required.'),
      status: 400,
      code: 'invalid_message',
    },
    { error: { code: '23505' }, status: 409, code: 'conflict' },
    { error: { code: '42501' }, status: 403, code: 'forbidden' },
    { error: { status: 429 }, status: 503, code: 'provider_unavailable' },
  ])('maps known failures to a stable $code response', ({ error, status, code }) => {
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(error, {} as Request, response as unknown as Response, vi.fn() as NextFunction);

    expect(response.status).toHaveBeenCalledWith(status);
    expect(response.json).toHaveBeenCalledWith({
      error: expect.objectContaining({ code, requestId: 'request-123' }),
    });
  });

  it('does not serialize raw unknown error details', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(
      new Error('postgres://admin:secret@private-host'),
      {} as Request,
      response as unknown as Response,
      vi.fn() as NextFunction
    );

    const payload = response.json.mock.calls[0]?.[0];
    expect(JSON.stringify(payload)).not.toContain('secret');
    expect(payload).toEqual({
      error: {
        code: 'internal_error',
        message: 'The request could not be completed.',
        requestId: 'request-123',
      },
    });
    log.mockRestore();
  });
});
