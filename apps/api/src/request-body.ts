import { BadRequestException, PayloadTooLargeException, type HttpException } from '@nestjs/common';
import { json, type NextFunction, type Request, type Response } from 'express';

/** The largest request body the API reads. A draft's text is far below it. */
const LIMIT = '100kb';

/**
 * Reads a JSON request body. A body that cannot be read never reaches a route,
 * and the parser's own message is not for people. A person often reads these
 * answers through an AI assistant, so they get a Builtiz sentence instead
 * (docs/ui-copy.md), in the same shape as every other refusal.
 */
export function readBody(): (request: Request, response: Response, next: NextFunction) => void {
  const parseJson = json({ limit: LIMIT });
  // Only JSON is read. A form is what a page on another site can send without asking, so a form body is never
  // taken for a draft, a post or a password: the route sees no body and refuses in its own words.
  return (request, response, next) => {
    parseJson(request, response, (problem?: unknown) => {
      if (!problem) return next();
      const tooLarge = (problem as { type?: unknown }).type === 'entity.too.large';
      const refusal: HttpException = tooLarge
        ? new PayloadTooLargeException('The request is too large, so nothing was changed. Send less than 100 KB.')
        : new BadRequestException("Builtiz couldn't read the request, so nothing was changed. Send the body as JSON.");
      response.status(refusal.getStatus()).json(refusal.getResponse());
    });
  };
}
