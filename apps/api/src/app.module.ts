import 'reflect-metadata';
import { Module, type DynamicModule, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Database } from '@builtiz/db';
import type { Queue } from '@builtiz/queue';
import { toNodeHandler } from 'better-auth/node';
import type { NextFunction, Request, Response } from 'express';
import { DraftsController } from './drafts.controller.js';
import { EarlyAccessController } from './early-access.controller.js';
import { SUPPORT_ENABLED, SupportController } from './support.controller.js';
import { PlanController } from './billing/plan.controller.js';
import type { SandboxCheckoutProvider } from './billing/provider.js';
import { HealthController } from './health.controller.js';
import { LinkPreviewsController } from './link-previews.controller.js';
import { NameSuggestionsController } from './name-suggestions.controller.js';
import { TagsController } from './tags.controller.js';
import type { Networks } from './networks/social-accounts.js';
import { PostsController } from './posts.controller.js';
import { hasProxySecret, NOT_THROUGH_THE_APP, ProxySecretGuard } from './proxy-secret.js';
import { readBody } from './request-body.js';
import { callLimitsOf } from './call-limit.js';
import { ADDRESS_UNNAMED_HEADER, CALLS_PER_MINUTE, RequestLimit, type RequestLimits } from './request-limit.js';
import { PADDLE_WEBHOOK_PATH, paddleWebhook, type WebhookDeps } from './billing/webhook.js';
import { ApprovalsController } from './approvals.controller.js';
import { AssistantsController } from './assistants.controller.js';
import { ASSISTANT_POSTING, AssistantReviewController } from './assistant-review.controller.js';
import type { PostingDeps } from './assistant-posting.js';
import { mailWebhook, RESEND_WEBHOOK_PATH, type MailWebhookDeps } from './mail-webhook.js';
import { createMcpRoutes } from './mcp-server.js';
import { placeChecker } from './networks/schedule-checks.js';
import { READ_FIRST_MS, readBeforeNewPost } from './read-before-new-post.js';
import { UndoLinksController } from './undo-links.controller.js';
import { settleAfterChange, settleAfterChangeKnown } from './billing/billing-job.js';
import { ASSISTANT_SERVER_PATHS, SIGNING_KEYS_PATH } from './sign-in/assistant-sign-in.js';
import { CLIENT_ADDRESS_HEADER, type SignIn } from './sign-in/auth.js';
import type { SignInConfig } from './sign-in/config.js';
import { SignInController } from './sign-in/sign-in.controller.js';
import { PublishingPreferencesController } from './publishing-preferences.controller.js';
import { PostTemplatesController } from './post-templates.controller.js';
import { SavedChoicesController } from './saved-choices.controller.js';
import { SocialAccountsController } from './social-accounts.controller.js';
import { SignedInGuard } from './sign-in/signed-in.guard.js';
import { ToolsController } from './tools.controller.js';
import type { Mailer } from './sign-in/mailer.js';
import { SANDBOX_CHECKOUT, ANALYTICS_SWITCH, DB, MAILER, NETWORKS, QUEUE, SIGN_IN, SIGN_IN_CONFIG, STATUS_KEPT_MS, STORAGE, VIDEO_PART_BYTES_TOKEN } from './tokens.js';
import { MediaController } from './media/media.controller.js';
import { PostImagesController } from './media/post-images.controller.js';
import { mediaHostRoute } from './media/media-host.js';
import type { Storage } from './media/storage.js';
import { AnalyticsController } from './analytics.controller.js';
import { ReportingExceptionFilter } from './error-filter.js';
import { KeyNotInUseFilter } from './key-not-in-use-filter.js';
import { reportError } from './error-reports.js';
import type { SwitchDeps } from './analytics-switch.js';

export interface AppDeps {
  db: Database;
  queue: Queue;
  /** When set, every route but the health checks needs the web app proxy's secret header. */
  proxySecrets?: string[];
  /** Sign-in: who is asking, and the library's own routes under /api/auth. */
  signIn: SignIn;
  signInConfig: SignInConfig;
  mailer: Mailer;
  /** Explicit opt-in. No support email is accepted when the API has no SMTP configuration. */
  supportEnabled?: boolean;
  /** The networks a social account can be on, and the keys that encrypt their stored sign-ins. */
  networks: Networks;
  /** "Share how I use Builtiz": how a turned-off account's data is deleted at PostHog. None: nothing is deleted there. */
  analytics?: SwitchDeps;
  /** Tests: smaller limits on calls to the MCP server. */
  mcpLimits?: { assistantPerMinute?: number; freePerMinute?: number; refusedTokensPerAddressPerMinute?: number; goneAssistantPerMinute?: number };
  /** Calls a minute to the API's own routes (request-limit.ts). Left out: `CALLS_PER_MINUTE`. `'off'`: tests that are not about it. */
  requestLimits?: RequestLimits | 'off';
  /** How long the status check's answer is kept, in milliseconds. Left out: every call reads (tests). The real API: 10 seconds. */
  statusKeptMs?: number;
  /** The payment provider's webhook (BILLING on). Undefined: its address answers 404. */
  billingWebhook?: WebhookDeps;
  /** The mail service's webhook (`RESEND_WEBHOOK_SECRET`). Undefined: its address answers 404. */
  mailWebhook?: MailWebhookDeps;
  sandboxCheckout?: SandboxCheckoutProvider;
  /** Where uploaded images are kept. Undefined: this copy runs text only, and uploads answer a plain refusal. */
  storage?: Storage;
  /** The media address's own host (`MEDIA_HOST`, media/media-host.ts). Undefined: no network fetches from this API. */
  mediaHost?: string;
  /** Tests only: the size of a video upload's parts, in place of 16 MiB. */
  videoPartBytes?: number;
}

function assistantPosting(deps: AppDeps): Omit<PostingDeps, 'db' | 'appUrl'> {
  return {
    queue: deps.queue,
    mailer: deps.mailer,
    check: placeChecker(deps.networks),
    readFirst: readBeforeNewPost(deps.networks, READ_FIRST_MS, 'assistant', deps.queue),
    changed: (accountId) => settleAfterChange({ db: deps.db, queue: deps.queue, billing: deps.networks.billing }, accountId),
    settled: async (accountId) => (await settleAfterChangeKnown({ db: deps.db, queue: deps.queue, billing: deps.networks.billing }, accountId)).settled,
  };
}

@Module({})
export class AppModule {
  static register(deps: AppDeps): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, PlanController, AnalyticsController, AssistantsController, AssistantReviewController, ApprovalsController, PostsController, DraftsController, SignInController, SocialAccountsController, SavedChoicesController, PostTemplatesController, PublishingPreferencesController, LinkPreviewsController, NameSuggestionsController, TagsController, EarlyAccessController, SupportController, ToolsController, UndoLinksController, MediaController, PostImagesController],
      providers: [
        { provide: DB, useValue: deps.db },
        { provide: QUEUE, useValue: deps.queue },
        { provide: ASSISTANT_POSTING, useValue: assistantPosting(deps) },
        { provide: SIGN_IN, useValue: deps.signIn },
        { provide: SIGN_IN_CONFIG, useValue: deps.signInConfig },
        { provide: MAILER, useValue: deps.mailer },
        { provide: SUPPORT_ENABLED, useValue: deps.supportEnabled ?? false },
        { provide: STATUS_KEPT_MS, useValue: deps.statusKeptMs ?? 0 },
        { provide: NETWORKS, useValue: deps.networks },
        { provide: SANDBOX_CHECKOUT, useValue: deps.sandboxCheckout ?? null },
        { provide: STORAGE, useValue: deps.storage ?? null },
        { provide: VIDEO_PART_BYTES_TOKEN, useValue: deps.videoPartBytes },
        { provide: ANALYTICS_SWITCH, useValue: deps.analytics ?? { deleter: { kind: 'off' } } },
      ],
    };
  }
}

/** The largest body the sign-in routes take, the same as every other route. */
const BODY_LIMIT_BYTES = 100_000;
/** The header in which the web app's proxy names how the browser made the call (its `sec-fetch-mode`). */
const FETCH_MODE_HEADER = 'x-builtiz-fetch-mode';

/** Builds the HTTP app. Shared by main.ts and the tests. */
export async function createApp(deps: AppDeps): Promise<INestApplication> {
  // The API reads request bodies itself, so a body it cannot read gets a plain sentence.
  const app = await NestFactory.create(AppModule.register(deps), { logger: ['error', 'warn', 'log'], bodyParser: false });
  // The sign-in library answers its own routes and reads their bodies itself, so it comes before the body reader.
  // It sits outside the guards below, so the proxy's secret is checked for it here.
  const signInRoutes = toNodeHandler(deps.signIn);
  const mcpRoutes = createMcpRoutes({
    db: deps.db,
    signIn: deps.signIn,
    config: deps.signInConfig,
    http: deps.networks.base.http,
    posting: assistantPosting(deps),
    ...(deps.mcpLimits ? { limits: deps.mcpLimits } : {}),
  });
  const paddleRoute = paddleWebhook(deps.billingWebhook);
  const resendRoute = mailWebhook(deps.mailWebhook);
  const secrets = deps.proxySecrets ?? [];
  const appUrl = deps.signInConfig.appUrl;
  const refuse = (response: Response, status: number, message: string) => {
    if (!response.headersSent) response.status(status).json({ message });
  };
  // First of all: the media host answers its one route (and passes on the host's readiness check), before any other
  // part of the API sees it.
  app.use(mediaHostRoute({ db: deps.db, storage: deps.storage ?? null, keys: deps.networks.keys, host: deps.mediaHost }));
  app.use((request: Request, response: Response, next: NextFunction) => {
    // Only a call that carries the proxy's secret is trusted to name the caller's address. Any other (no proxy in
    // front, or a route the proxy's secret does not guard, such as the status check) gets the connection's own: a
    // header a caller sent is overwritten, so the limits cannot be dodged, or turned on someone else, by making
    // addresses up.
    const throughProxy = secrets.length > 0 && hasProxySecret(secrets, request.headers);
    const named = throughProxy && Boolean(request.headers[CLIENT_ADDRESS_HEADER]);
    // Through the proxy with no address named, the connection's address is the proxy's own, the same for every
    // caller: marked, so the count of calls by address (request-limit.ts) leaves such a call out and one caller
    // cannot use up everyone's allowance. The mark is the API's own: one a caller sent is removed.
    if (throughProxy && !named) request.headers[ADDRESS_UNNAMED_HEADER] = '1';
    else delete request.headers[ADDRESS_UNNAMED_HEADER];
    if (!named) request.headers[CLIENT_ADDRESS_HEADER] = request.socket.remoteAddress ?? '';
    // The payment provider calls the API's own address with no proxy secret and no person: its signature, over the
    // raw body, is checked by the route itself (billing/webhook.ts). Before the body reader, which would rewrite it.
    if (request.path === PADDLE_WEBHOOK_PATH) return paddleRoute(request, response);
    // The mail service, in the same way (mail-webhook.ts).
    if (request.path === RESEND_WEBHOOK_PATH) return resendRoute(request, response);
    if (!request.path.startsWith('/api/')) {
      // The MCP server and the descriptions assistants read before signing in (mcp-server.ts). Behind the proxy, like the rest.
      if (secrets.length > 0 && !hasProxySecret(secrets, request.headers)) return refuse(response, 403, NOT_THROUGH_THE_APP);
      return mcpRoutes.handle(request, response, next);
    }
    if (!request.path.startsWith('/api/auth/')) return next();
    if (secrets.length > 0 && !hasProxySecret(secrets, request.headers)) return refuse(response, 403, NOT_THROUGH_THE_APP);
    // How the browser made the call, as the web app's proxy saw it: the proxy's own fetch always says `cors`. The
    // library sends a browser that opened an assistant's sign-in link on to the permission screen only for a page load.
    const fetchMode = request.headers[FETCH_MODE_HEADER];
    if (typeof fetchMode === 'string' && /^(navigate|cors|no-cors|same-origin)$/.test(fetchMode)) request.headers['sec-fetch-mode'] = fetchMode;
    if (request.path === SIGNING_KEYS_PATH) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(response, 405, 'This address takes only GET. Nothing was changed.');
      delete request.headers.cookie;
    } else if (ASSISTANT_SERVER_PATHS.has(request.path)) {
      // An assistant's own server calls these, with no browser: no `origin`, and a form body as OAuth sends it. They
      // are protected by the OAuth rules instead (PKCE, single-use codes, the token's audience). No cookie counts here,
      // so a browser's sign-in can never be turned into an assistant's token or app.
      delete request.headers.cookie;
      const size = request.headers['content-length'];
      if (request.method !== 'POST' || request.headers['transfer-encoding'] !== undefined || Number(size ?? 0) > BODY_LIMIT_BYTES) {
        return refuse(response, 400, 'Send this as one POST of less than 100 KB that says its size. Nothing was changed.');
      }
    } else if (request.method !== 'GET' && request.method !== 'HEAD') {
      // The same rules as our own routes, checked here because the library checks where a call came from only
      // when it carries a cookie: a call that changes something names the web app as its origin, is JSON, and is small.
      if (request.headers.origin !== appUrl) return refuse(response, 403, NOT_THROUGH_THE_APP);
      const size = request.headers['content-length'];
      // A body must say its size. (No size and no body is fine: a sign-out sends none.)
      if (request.headers['transfer-encoding'] !== undefined || Number(size ?? 0) > BODY_LIMIT_BYTES) {
        return refuse(response, 413, 'The request is too large or does not say its size, so nothing was changed. Send less than 100 KB.');
      }
      if (Number(size ?? 0) > 0 && !/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
        return refuse(response, 415, "Builtiz couldn't read the request, so nothing was changed. Send the body as JSON.");
      }
    }
    // The library answers by itself. If it fails instead (a request it cannot read, a database that does not
    // answer), the failure is caught here: left alone it would stop the whole API.
    Promise.resolve()
      .then(() => signInRoutes(request, response))
      .catch((error: unknown) => {
        reportError(error, { where: 'api', route: `${request.method} /api/auth` });
        refuse(response, 503, "Builtiz couldn't answer this right now. Nothing was changed. Try again in 1 minute.");
      });
  });
  app.use(readBody());
  app.setGlobalPrefix('api');
  // An error a route did not expect goes to Sentry too, only when error reports are on; the answer is the same.
  app.useGlobalFilters(new ReportingExceptionFilter(app.getHttpAdapter()));
  // After the one above, so it is asked first: a sign-in that cannot be saved for this API's key gets a plain sentence.
  app.useGlobalFilters(new KeyNotInUseFilter(deps.db));
  // The proxy's secret first, then the signed-in person: every route but the open ones needs both.
  if (secrets.length > 0) app.useGlobalGuards(new ProxySecretGuard(secrets));
  const requestLimit = deps.requestLimits === 'off' ? undefined : new RequestLimit(callLimitsOf(deps.db), deps.requestLimits ?? CALLS_PER_MINUTE, deps.signInConfig.secret);
  app.useGlobalGuards(new SignedInGuard(deps.signIn, deps.db, deps.signInConfig.appUrl, requestLimit, deps.networks.billing?.mode === 'free' || deps.networks.billing?.mode === 'live'));
  // Do not tell callers which server framework answers them.
  (app.getHttpAdapter().getInstance() as { disable(setting: string): void }).disable('x-powered-by');
  return app;
}
