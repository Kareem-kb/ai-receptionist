import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { errorMiddleware, HttpError, notFoundMiddleware, requestContextMiddleware } from './error-middleware.js';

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

describe('a server error never reveals what went wrong to the client', () => {
  it('returns exactly the generic envelope and nothing else', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(
      new Error('SELECT * FROM patients WHERE ssn = 123456789'),
      {} as Request,
      response as unknown as Response,
      vi.fn() as NextFunction
    );

    const payload = response.json.mock.calls[0]?.[0];
    expect(payload).toEqual({
      error: {
        code: 'internal_error',
        message: 'The request could not be completed.',
        requestId: 'request-123',
      },
    });
    expect(Object.keys(payload)).toEqual(['error']);
    expect(Object.keys(payload.error)).toEqual(['code', 'message', 'requestId']);
    expect(JSON.stringify(payload)).not.toContain('ssn');
    expect(JSON.stringify(payload)).not.toContain('patients');
    log.mockRestore();
  });

  it('keeps the real message and stack in the server log so a 500 can be triaged', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';
    const failure = new Error('connection refused by db-primary.internal:5432');

    errorMiddleware(failure, {} as Request, response as unknown as Response, vi.fn() as NextFunction);

    expect(log).toHaveBeenCalledOnce();
    const [label, details] = log.mock.calls[0] as [string, Record<string, unknown>];
    expect(label).toBe('[HTTP] unhandled request error');
    expect(details.requestId).toBe('request-123');
    expect(details.errorType).toBe('Error');
    expect(details.message).toBe('connection refused by db-primary.internal:5432');
    expect(String(details.stack)).toContain('connection refused');
    log.mockRestore();
  });

  it('drops every ZodError issue detail and returns one fixed message', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';
    const failure = z
      .object({ apiKey: z.string().min(1, 'internal-secret-token-in-issue') })
      .safeParse({});
    expect(failure.error).toBeDefined();

    errorMiddleware(
      failure.error,
      {} as Request,
      response as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'invalid_request',
        message: 'The request payload is invalid.',
        requestId: 'request-123',
      },
    });
    expect(JSON.stringify(response.json.mock.calls[0]?.[0])).not.toContain('internal-secret-token');
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('never echoes a database error message back to the caller', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(
      { code: '23503', message: 'insert or update on table "bookings" violates foreign key' },
      {} as Request,
      response as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'invalid_request',
        message: 'The request is not valid for the current state.',
        requestId: 'request-123',
      },
    });
    expect(JSON.stringify(response.json.mock.calls[0]?.[0])).not.toContain('bookings');
    log.mockRestore();
  });

  it('does let a deliberate HttpError message reach the client', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(
      new HttpError(409, 'slot_taken', 'That time was just booked. Pick another slot.'),
      {} as Request,
      response as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(response.status).toHaveBeenCalledWith(409);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'slot_taken',
        message: 'That time was just booked. Pick another slot.',
        requestId: 'request-123',
      },
    });
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('handles a thrown non-Error value without crashing', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware('a bare string was thrown', {} as Request, response as unknown as Response, vi.fn() as NextFunction);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'internal_error',
        message: 'The request could not be completed.',
        requestId: 'request-123',
      },
    });
    expect(JSON.stringify(response.json.mock.calls[0]?.[0])).not.toContain('bare string');
    log.mockRestore();
  });
});

describe('the error log stays quiet for client mistakes', () => {
  it.each([
    new HttpError(400, 'invalid_message', 'A message is required.'),
    new HttpError(403, 'forbidden', 'Not allowed.'),
    new HttpError(409, 'conflict', 'Already exists.'),
  ])('does not log a $code response', (error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(error, {} as Request, response as unknown as Response, vi.fn() as NextFunction);

    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('logs a 503 provider failure because it still needs triage', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    errorMiddleware(
      { status: 503, message: 'upstream timed out' },
      {} as Request,
      response as unknown as Response,
      vi.fn() as NextFunction
    );

    expect(response.status).toHaveBeenCalledWith(503);
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});

describe('an inbound request id is only echoed when it is safe', () => {
  const withHeader = (value: string | undefined) => {
    const request = { header: vi.fn().mockReturnValue(value) } as unknown as Request;
    const response = responseDouble();
    requestContextMiddleware(request, response as unknown as Response, vi.fn());
    return response;
  };

  it('accepts a well-formed inbound id', () => {
    const response = withHeader('req_abc-123.def:ghi');
    expect(response.locals.requestId).toBe('req_abc-123.def:ghi');
    expect(response.setHeader).toHaveBeenCalledWith('x-request-id', 'req_abc-123.def:ghi');
  });

  it('generates a fresh id when the inbound one is missing', () => {
    const response = withHeader(undefined);
    expect(response.locals.requestId).toMatch(/^[0-9a-f-]{36}$/u);
  });

  it('rejects an inbound id long enough to bloat every log line', () => {
    const response = withHeader('a'.repeat(129));
    expect(response.locals.requestId).not.toBe('a'.repeat(129));
    expect(String(response.locals.requestId).length).toBe(36);
  });

  it('rejects characters that could inject a response header', () => {
    for (const hostile of ['bad\r\nSet-Cookie: admin=1', 'bad value', 'bad,value', '<script>', '']) {
      const response = withHeader(hostile);
      expect(response.locals.requestId).not.toBe(hostile);
    }
  });
});

describe('unknown endpoints use the same error envelope', () => {
  it('returns a structured 404 carrying the request id', () => {
    const response = responseDouble();
    response.locals.requestId = 'request-123';

    notFoundMiddleware({} as Request, response as unknown as Response, vi.fn() as NextFunction);

    expect(response.status).toHaveBeenCalledWith(404);
    expect(response.json).toHaveBeenCalledWith({
      error: {
        code: 'not_found',
        message: 'Endpoint not found.',
        requestId: 'request-123',
      },
    });
  });
});

describe('an already-flushed response is handed back to Express', () => {
  it('delegates instead of writing a second status', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = responseDouble();
    Object.assign(response, { headersSent: true });
    response.locals.requestId = 'request-123';
    const next = vi.fn();
    const failure = new Error('stream already ended');

    errorMiddleware(failure, {} as Request, response as unknown as Response, next);

    expect(next).toHaveBeenCalledWith(failure);
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
