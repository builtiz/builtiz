import { timingSafeEqual } from 'node:crypto';
import { NOT_THROUGH_THE_APP } from '@builtiz/contracts';
import { ForbiddenException, type CanActivate, type ExecutionContext } from '@nestjs/common';

/**
 * On the hosted copy, browsers and AI assistants reach the API through the web
 * app's proxy, which adds this header. The API host's own address then answers
 * nobody else (architecture: Sign-in and sessions). A self-hosted copy has no
 * proxy and sets no secret, so the check is off.
 */
export const PROXY_SECRET_HEADER = 'x-builtiz-proxy-secret';

/** The host calls these directly to see whether the service is up. */
const OPEN_PATHS = new Set(['/api/healthz', '/api/readyz', '/api/status', '/api/status/publishing']);

const MIN_LENGTH = 32;
const MAX_SECRETS = 2;

/** Reads PROXY_SECRETS: the current secret, then optionally the previous one during a rotation. */
export function parseProxySecrets(value: string | undefined): string[] {
  const secrets = (value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (secrets.length > MAX_SECRETS) {
    throw new Error(`PROXY_SECRETS holds at most ${MAX_SECRETS} secrets: the current one and the previous one.`);
  }
  if (secrets.some((s) => s.length < MIN_LENGTH)) {
    throw new Error(`Each secret in PROXY_SECRETS needs at least ${MIN_LENGTH} characters.`);
  }
  return secrets;
}

// The sentence lives in the contracts, so the web app can tell this refusal from every other one.
export { NOT_THROUGH_THE_APP };

/** True when a request carries one of the proxy's secrets. */
export function hasProxySecret(secrets: string[], headers: Record<string, string | string[] | undefined>): boolean {
  const header = headers[PROXY_SECRET_HEADER];
  const given = Buffer.from(typeof header === 'string' ? header : '', 'utf8');
  // Compare against every secret, in constant time for equal lengths, so timing reveals nothing.
  let ok = false;
  for (const secret of secrets) {
    const expected = Buffer.from(secret, 'utf8');
    if (expected.length === given.length && timingSafeEqual(expected, given)) ok = true;
  }
  return ok;
}

export class ProxySecretGuard implements CanActivate {
  constructor(private readonly secrets: string[]) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<{ path: string; headers: Record<string, string | string[] | undefined> }>();
    if (OPEN_PATHS.has(request.path)) return true;
    if (!hasProxySecret(this.secrets, request.headers)) throw new ForbiddenException(NOT_THROUGH_THE_APP);
    return true;
  }
}
