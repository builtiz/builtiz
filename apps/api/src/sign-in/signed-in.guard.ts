import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Database } from '@builtiz/db';
import { ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { outageOver, reportOutage } from '../error-reports.js';
import { notSignedIn, SIGNED_IN, type SignedIn } from '../account.js';
import { NOT_THROUGH_THE_APP } from '../proxy-secret.js';
import type { RequestLimit } from '../request-limit.js';
import { accountOf, ensureAccountFor } from './accounts.js';
import type { SignIn } from './auth.js';

/** The header in which the web app names the account a call is meant for. */
export const ACCOUNT_HEADER = 'x-builtiz-account';

/** Routes anyone may call: the host's health checks, what the sign-in screen needs before anyone is signed in, and the public pages' "Email me at launch" and free tools. */
// `/api/billing/webhook/paddle`: the payment provider calls it with no person; its signature is the proof, checked by
// the route itself, which answers before any guard runs (app.module.ts). Listed so the list says every open route.
// `/api/email/webhook/resend`: the same for the mail service (mail-webhook.ts).
// The free tools (tools.controller.ts): a visitor to the public pages has no account. Each reads only public facts a
// server states, keeps nothing a visitor typed, and limits lookups per visitor's address.
export const OPEN_PATHS = new Set(['/api/healthz', '/api/readyz', '/api/status', '/api/status/publishing', '/api/sign-in-options', '/api/setup', '/api/early-access', '/api/billing/webhook/paddle', '/api/email/webhook/resend', '/api/tools/mastodon-limit', '/api/tools/mastodon-limits']);

/**
 * Open routes with an id in them. The Undo in the email for an AI assistant's post due within the hour (Post now included) works without sign-in (the
 * person may read the email on a phone where they are signed out); the secret in its link is what allows it, it
 * works once, and it can only move posts back to drafts (assistant-posting.ts, `undoByLink`).
 */
// A post's image while it is sent (media/post-images.ts): the network that fetches it (Threads) has no session here;
// the mark in the address, made from TOKEN_KEYS, is what allows it, and only while that post is being sent. Any three
// parts are let through, so the route answers every miss the same way.
const OPEN_PATTERNS = [/^\/api\/undo-links\/[^/]{1,64}$/, /^\/api\/post-images\/[^/]{1,64}\/[^/]{1,64}\/[^/]{1,64}$/];

export function isOpenPath(path: string): boolean {
  return OPEN_PATHS.has(path) || OPEN_PATTERNS.some((pattern) => pattern.test(path));
}

interface HttpRequest {
  method: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
}
interface HttpResponse {
  append(name: string, value: string): unknown;
  setHeader(name: string, value: string): unknown;
}

/** The host's own checks: never counted, so a busy minute cannot make the host think the API is down. */
const NEVER_LIMITED = new Set(['/api/healthz', '/api/readyz', '/api/status', '/api/status/publishing']);

/**
 * Every route but the open ones needs a signed-in person. The cookie is checked
 * against the database on each request, so signing out, or deleting a
 * signed-in device, takes effect at once.
 */
export class SignedInGuard implements CanActivate {
  constructor(
    private readonly signIn: SignIn,
    private readonly db: Database,
    /** The web app's own address. A call that changes something must come from there. */
    private readonly appUrl: string,
    /** Calls a minute, per account and per caller's address (request-limit.ts). None: nothing is counted. */
    private readonly limit?: RequestLimit,
    private readonly freePlanEnrolled = false,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<HttpRequest>();
    // A call that changes something must name the web app as where it came from. A browser always says where a
    // POST came from, so a page on any other address, a sibling address or another port included, is refused here,
    // whether or not the proxy stands in front. Reads change nothing and are not checked.
    if (request.method !== 'GET' && request.method !== 'HEAD' && request.headers.origin !== this.appUrl) {
      throw new ForbiddenException(NOT_THROUGH_THE_APP);
    }
    const response = http.getResponse<HttpResponse>();
    const limit = NEVER_LIMITED.has(request.path) ? undefined : this.limit;
    const address = limit?.address(request.headers);
    const open = isOpenPath(request.path);
    // An address already over its limit is refused here, before anything is read from the database, but only a call
    // that cannot be a signed-in person's: an open route, or one with no cookie. A call with a cookie has its sign-in
    // read first, so a flood from an address never locks out the people signed in behind it (an office, a phone network).
    if (limit && address && (open || request.headers.cookie === undefined)) limit.refuseKnown(address, response);
    // A sign-in whose account is over its limit: refused the same way, before the sign-in is read again.
    if (!open) limit?.refuseKnownSignIn(request.headers, response);
    if (open) {
      if (limit && address) await limit.countAddress(address, response);
      return true;
    }
    // If the sign-in library fails instead of answering (a database that does not answer), the caller gets our
    // sentence, never the library's, and is not told they are signed out: their sign-in may be fine.
    // The failure is reported first: answered with a 503, it never reaches the error filter. Once per outage: every
    // request meets this check, so a database down for an hour would otherwise report on every call.
    const found = await this.signIn.api.getSession({ headers: fromNodeHeaders(request.headers), returnHeaders: true }).catch((error: unknown) => {
      const path = (request as { route?: { path?: unknown } }).route?.path;
      reportOutage('sign-in-check', error, { where: 'api', ...(typeof path === 'string' ? { route: `${request.method} ${path}` } : {}) });
      throw new ServiceUnavailableException("Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.");
    });
    outageOver('sign-in-check');
    const session = found.response;
    if (!session) {
      // Nobody signed in: counted by the address, so a script without a sign-in (or with a made-up one) is slowed too.
      if (limit && address) await limit.countAddress(address, response);
      throw notSignedIn();
    }
    // On a day the sign-in is used it is renewed, and the browser's cookie is renewed with it.
    for (const cookie of found.headers.getSetCookie()) response.append('set-cookie', cookie);
    const accountId = (await accountOf(this.db, session.user.id)) ?? (await ensureAccountFor(this.db, session.user.id, { freePlanEnrolled: this.freePlanEnrolled }));
    await limit?.countAccount(accountId, session.session.token, response);
    // A browser tab can outlive the person who opened it: its sign-in ends, and someone else signs in on the same
    // browser. A call the tab then sends would carry the new person's cookie with the first person's draft. So the
    // web app names the account each call is meant for, and a call meant for another account is refused here,
    // whatever the tab believes.
    const meantFor = request.headers[ACCOUNT_HEADER];
    if (meantFor !== undefined && meantFor !== accountId) {
      throw new ForbiddenException('This was meant for another account than the one signed in now, so nothing was changed.');
    }
    const who: SignedIn = { userId: session.user.id, accountId, email: session.user.email, name: session.user.name, sessionToken: session.session.token };
    (request as unknown as Record<symbol, SignedIn>)[SIGNED_IN] = who;
    return true;
  }
}
