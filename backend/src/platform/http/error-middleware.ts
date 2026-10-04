import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';

export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

const safeRequestId = (value: string | undefined): string | undefined =>
  value && value.length <= 128 && /^[A-Za-z0-9._:-]+$/u.test(value) ? value : undefined;

export const requestContextMiddleware: RequestHandler = (request, response, next) => {
  const requestId = safeRequestId(request.header('x-request-id')) ?? randomUUID();
  response.locals.requestId = requestId;
  response.setHeader('x-request-id', requestId);
  next();
};

export const notFoundMiddleware: RequestHandler = (_request, response) => {
  response.status(404).json({
    error: {
      code: 'not_found',
      message: 'Endpoint not found.',
      requestId: response.locals.requestId,
    },
  });
};

const errorDetails = (error: unknown): { statusCode: number; code: string; message: string } => {
  if (error instanceof HttpError) {
    return {
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
    };
  }
  if (error instanceof ZodError) {
    return {
      statusCode: 400,
      code: 'invalid_request',
      message: 'The request payload is invalid.',
    };
  }
  if (
    error instanceof SyntaxError &&
    'status' in error &&
    (error as SyntaxError & { status?: number }).status === 400
  ) {
    return {
      statusCode: 400,
      code: 'invalid_json',
      message: 'The request body must be valid JSON.',
    };
  }
  const record =
    error !== null && typeof error === 'object'
      ? (error as { code?: unknown; status?: unknown; statusCode?: unknown })
      : undefined;
  if (record?.code === '23505') {
    return {
      statusCode: 409,
      code: 'conflict',
      message: 'The requested change conflicts with the current state.',
    };
  }
  if (['23503', '23514', '22P02'].includes(String(record?.code))) {
    return {
      statusCode: 400,
      code: 'invalid_request',
      message: 'The request is not valid for the current state.',
    };
  }
  if (record?.code === '42501' || record?.status === 403 || record?.statusCode === 403) {
    return {
      statusCode: 403,
      code: 'forbidden',
      message: 'You are not authorized to perform this action.',
    };
  }
  if (record?.status === 401 || record?.statusCode === 401) {
    return {
      statusCode: 401,
      code: 'unauthorized',
      message: 'Authentication is required.',
    };
  }
  if (
    record?.status === 429 ||
    record?.statusCode === 429 ||
    record?.status === 502 ||
    record?.statusCode === 502 ||
    record?.status === 503 ||
    record?.statusCode === 503
  ) {
    return {
      statusCode: 503,
      code: 'provider_unavailable',
      message: 'An upstream service is temporarily unavailable.',
    };
  }
  return {
    statusCode: 500,
    code: 'internal_error',
    message: 'The request could not be completed.',
  };
};

export const errorMiddleware: ErrorRequestHandler = (error, _request, response, next) => {
  const details = errorDetails(error);
  if (details.statusCode >= 500) {
    // The client response stays generic; the server log must not, or every 500
    // logs the identical "errorType: Error" and cannot be triaged at all.
    console.error('[HTTP] unhandled request error', {
      requestId: response.locals.requestId,
      errorType: error instanceof Error ? error.name : 'UnknownError',
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : undefined,
    });
  }
  // Writing a status onto an already-flushed response throws
  // ERR_HTTP_HEADERS_SENT from inside the error handler, which Express cannot
  // recover from. Delegate so the built-in handler destroys the socket instead.
  if (response.headersSent) {
    next(error);
    return;
  }
  response.status(details.statusCode).json({
    error: {
      code: details.code,
      message: details.message,
      requestId: response.locals.requestId,
    },
  });
};
