import { z } from '@hono/zod-openapi';
import type { Context, ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export const errorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
});

export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;

  constructor(status: ContentfulStatusCode, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function errorResponse(c: Context, error: ApiError) {
  if (error.status === 401 && error.code === 'UNAUTHORIZED') {
    c.header('WWW-Authenticate', 'Bearer');
  }
  return c.json({ error: { code: error.code, message: error.message } }, error.status);
}

export const handleError: ErrorHandler = (error, c) => {
  if (error instanceof ApiError) {
    return errorResponse(c, error);
  }
  if (error instanceof HTTPException && error.status < 500) {
    return errorResponse(c, new ApiError(error.status, 'INVALID_REQUEST', 'Invalid request'));
  }
  process.stderr.write('Unhandled API error\n');
  return errorResponse(c, new ApiError(500, 'INTERNAL_ERROR', 'An unexpected error occurred'));
};

export function errorDocumentation(description: string) {
  return { description, content: { 'application/json': { schema: errorSchema } } };
}
