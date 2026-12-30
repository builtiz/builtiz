import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { mcp } from '@better-auth/mcp';
import { oauthDeviceAuthorization } from '@better-auth/oauth-provider';
import {
  authDeviceCodes,
  authOauthAccessTokens,
  authOauthClientAssertions,
  authOauthClientResources,
  authOauthClients,
  authOauthConsents,
  authOauthRefreshTokens,
  authOauthResources,
  authOneTimeCodes,
  authRateLimits,
  authSessions,
  authSignInMethods,
  authSigningKeys,
  authUsers,
  type Database,
} from '@builtiz/db';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { jwt } from 'better-auth/plugins';
import { addressOf, allPlacesAllowed, disconnectEveryAssistant, ensureCommandLineClient, markConnected, samePlaceAsAllowed, hasLiveAssistant } from '../assistants.js';
import { reportError } from '../error-reports.js';
import { ASSISTANT_SCOPES, ASSISTANT_TOKEN_ROUTES, CLOSED_ASSISTANT_PATHS, COMMAND_LINE_CLIENT_ID, DEVICE_CODE_GRANT, DEVICE_CODE_MINUTES, DEVICE_CODE_POLL_SECONDS } from './assistant-sign-in.js';
import { ensureAccountFor, reportAccountCreated } from './accounts.js';
import { hostedSignupsHavePlan } from '../billing/billing-agree.js';
import type { BillingMode } from '../billing/plans.js';
import type { SignInConfig } from './config.js';
import { and, eq } from 'drizzle-orm';
import { newSignIn } from './devices.js';
import { cookieFrom, countPeople, forgetUnconfirmedPeople, isWaitingCodeHash, makeFirstPersonCode, PASS_COOKIE, readPass, useFirstPersonCode } from './first-person.js';
import { emails, type Email, type Mailer } from './mailer.js';
import { NOTHING_TAKEN_OVER, signUpByLink, takeOver, type TakenOver } from './sign-up-by-link.js';

/**
 * The header the caller's address travels in. Behind the web app's proxy, the proxy sets it and the API takes it
 * only with the proxy's secret. With no proxy secret, the API overwrites it with the address the connection came from.
 */
export const CLIENT_ADDRESS_HEADER = 'x-builtiz-client-ip';

/**
 * Why an account was not created. These reach a caller only from a network sign-in. For email, the library answers
 * a refused sign-up like a new one, so the answer never says whether an email has an account.
 */
export const SIGN_UPS_CLOSED = 'sign_ups_closed';
export const NEEDS_SETUP_CODE = 'needs_setup_code';
export const NETWORK_EMAIL_UNCONFIRMED = 'network_email_unconfirmed';
/** A password change from a session on an account never confirmed. */
export const NOT_YOURS_YET = 'This account\'s email was never confirmed, so nothing was changed. Confirm it with "Forgot password?" on the sign-in screen.';

const DAY = 24 * 60 * 60;

/** Better Auth's own addresses this copy never uses. Closed, so there is less to attack. */
const UNUSED_PATHS = ['/send-verification-email', '/update-user', '/delete-user', '/change-email', '/refresh-token', '/get-access-token', '/account-info', ...CLOSED_ASSISTANT_PATHS];

/**
 * Whether a completed reset may confirm an account never confirmed (and so take it over). A reset proves the inbox,
 * as Create account's link does, but a reset link can be opened in any browser it is sent to: on a new copy with
 * nobody yet it would make the first account, so there it never does (the installer uses the set-up code and Create
 * account's link). A rule that cannot be read takes nobody over.
 */
export async function resetMayTakeOver(signUps: SignInConfig['signUps'], countConfirmed: () => Promise<number>): Promise<boolean> {
  if (signUps !== 'first-person') return true;
  return countConfirmed().then((count) => count > 0, () => false);
}

/** The answer of `resetMayTakeOver`, read before the library's reset, for its `onPasswordReset`. */
const resetTakesOver = new WeakMap<Request, boolean>();

export interface SignInDeps {
  db: Database;
  config: SignInConfig;
  mailer: Mailer;
  billingMode?: BillingMode;
  log?: (line: string) => void;
}

/**
 * Sign-in, built on Better Auth: people, their passwords and networks, the
 * cookie, and the emails. Everything Builtiz decides itself is here in one
 * place: who may create an account, how long a sign-in lasts, which of the
 * library's addresses are open.
 */
export function createSignIn({ db, config, mailer, billingMode = 'off', log = console.log }: SignInDeps): SignIn {
  const { appUrl, networks } = config;
  const withMail = Boolean(config.mail);
  const freePlanEnrolled = billingMode === 'free' || billingMode === 'live';
  // Who may make an account here: anyone (open), nobody (closed, or a new copy whose first person exists), or on a new
  // copy only a browser that typed the set-up code. Create account's link and a reset that confirms an email both ask it.
  const mayStart = async (headers: Headers | undefined): Promise<'send' | 'closed' | 'needs_code'> => {
    if (config.signUps === 'open') return (await hostedSignupsHavePlan(db, appUrl, billingMode)) ? 'send' : 'closed';
    if (config.signUps === 'closed' || (await countPeople(db, { confirmedOnly: true })) > 0) return 'closed';
    // A new copy: only a browser that typed the set-up code. The code is used when the account is made.
    const pass = readPass(config.secret, cookieFrom(headers?.get('cookie'), PASS_COOKIE));
    return pass && (await isWaitingCodeHash(db, pass, { confirmedOnly: true })) ? 'send' : 'needs_code';
  };

  /**
   * Emails are sent without making the caller wait. An answer that waited for the mail service would take longer
   * for an email that has an account than for one that has none, and that difference tells a stranger which exist.
   */
  const send = (email: Email): void => {
    void mailer.send(email).catch(() => log(`[api] An email could not be sent: ${email.subject}`));
  };

  /** After the first-person code is used with nobody created, a new one is made, so a failed first try is not a dead end. */
  const offerNewCode = () => {
    const timer = setTimeout(() => {
      void announceFirstPersonCode({ db, config, log }).catch(() => undefined);
    }, 15_000);
    timer.unref();
  };

  const library = betterAuth({
    appName: 'Builtiz',
    baseURL: appUrl,
    basePath: '/api/auth',
    secret: config.secret,
    telemetry: { enabled: false },
    // The library's log lines carry the failed statement's values: a session's cookie value, an email. Only its
    // own message is logged, never what comes with it.
    logger: { log: (level, message) => log(`[sign-in] ${level}: ${message.split('\n')[0]?.slice(0, 200) ?? ''}`) },
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: {
        user: authUsers,
        session: authSessions,
        account: authSignInMethods,
        verification: authOneTimeCodes,
        rateLimit: authRateLimits,
        oauthClient: authOauthClients,
        oauthResource: authOauthResources,
        oauthClientResource: authOauthClientResources,
        oauthRefreshToken: authOauthRefreshTokens,
        oauthAccessToken: authOauthAccessTokens,
        oauthConsent: authOauthConsents,
        oauthClientAssertion: authOauthClientAssertions,
        jwks: authSigningKeys,
        deviceCode: authDeviceCodes,
      },
    }),
    plugins: [
      // Signs assistants' access tokens. Its own token route is closed (CLOSED_ASSISTANT_PATHS): a browser's sign-in
      // never becomes a token, and only the assistant sign-in below gives one out.
      jwt({ disableSettingJwtHeader: true }),
      // AI assistants sign in with OAuth (docs/architecture.md, "AI assistants"). Builtiz is the authorization server
      // and the MCP server is the one place its tokens are for. What an assistant may do is ours, not the token's:
      // the `assistants` row is read on every call (assistants.ts).
      mcp({
        resource: config.mcpUrl,
        // One screen for both: a signed-out person is sent from it to sign-in and back to it (the web app's
        // signed-out rule), with the signed request still in its address.
        loginPage: `${appUrl}/assistants/allow`,
        consentPage: `${appUrl}/assistants/allow`,
        scopes: [...ASSISTANT_SCOPES],
        // Apps that register themselves get every scope offered; the person narrows it on the permission screen.
        clientRegistrationDefaultScopes: [...ASSISTANT_SCOPES],
        // Most assistants register by description (below); some only by Dynamic Client Registration (Grok Build,
        // Antigravity's remote agents). Registering lets nothing in: a person still allows it, and one nobody
        // allowed within a day is deleted (assistant-sign-in.ts).
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationRequirePKCE: true,
        // Claude Code and VS Code sign in through a return address on the person's own computer (127.0.0.1 on any
        // port) and register without saying they are apps on a computer: such an address makes them one.
        clientRegistrationDefaultApplicationType: 'infer',
        // Access lasts 15 minutes. Disconnect does not wait for that: every call reads the assistant's row.
        accessTokenExpiresIn: 15 * 60,
        refreshTokenExpiresIn: 30 * DAY,
      }),
      // The way the MCP specification registers an app: by the address of its published description, read once
      // through a guard that refuses private addresses.
      // A described app's return addresses must be on its description's own host (an app on the person's computer
      // still may use 127.0.0.1 or its own scheme), so the host the permission screen names is where the code goes.
      cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28', originBoundFields: ['redirect_uris', 'post_logout_redirect_uris'] }),
      // A terminal signs in with a code (`builtiz login`, RFC 8628) and collects the same assistant's key at the token
      // route, never a full sign-in. Only Builtiz's own command line may ask for a code (the hook below). The person
      // allows it on Builtiz's screen, which writes the assistant's row (assistants.controller.ts); the library's own
      // screens for it are closed (CLOSED_ASSISTANT_PATHS).
      oauthDeviceAuthorization({ verificationUri: `${appUrl}/assistants/code`, expiresIn: `${DEVICE_CODE_MINUTES}m`, interval: `${DEVICE_CODE_POLL_SECONDS}s` }),
      // With mail, Create account asks only for the email; the password is chosen from the emailed link (sign-up-by-link.ts).
      ...(withMail
        ? [
            signUpByLink({
              db,
              appUrl,
              mayStart,
              privateSignup: { config, billingMode },
              sendLink: (email, link) => send(emails.finishSignUp(email, link)),
              sendAlreadyHave: (email) => send(emails.alreadyHaveAccount(email, appUrl)),
              sendTakenOver: (email, takenOver) => send(emails.passwordChanged(email, appUrl, takenOver.assistants, takenOver)),
              sendWelcome: (email) => send(emails.welcome(email, appUrl)),
              report: (error, route) => reportError(error, { where: 'api', route }),
            }),
          ]
        : []),
    ],
    advanced: {
      // The database makes every id, as it does for every other table.
      database: { generateId: 'uuid' },
      cookiePrefix: 'builtiz',
      // Said out loud: a call from another site is always refused. (Left unsaid, the library turns this check off under a test runner.)
      disableOriginCheck: false,
      disableCSRFCheck: false,
      useSecureCookies: appUrl.startsWith('https://'),
      // The caller's address is read from one header that the API sets itself (app.module.ts), never from one a caller can send.
      ipAddress: { ipAddressHeaders: [CLIENT_ADDRESS_HEADER] },
    },
    // A sign-in lasts 7 days and is renewed on a day it is used, so only 7 days away ends it.
    session: { expiresIn: 7 * DAY, updateAge: DAY },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      // With mail, an account made before the email-link sign-up and never confirmed cannot sign in with its
      // password: whoever set it may not own the email. Every account made now is confirmed by its link.
      requireEmailVerification: withMail,
      // Creating an account never signs in by itself. The library then answers every sign-up the same way, with or
      // without mail settings, so the answer never says whether the email already has an account.
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      // The library signs out every session in the same transaction as the new password, so nothing is half done.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => send(emails.resetPassword(user.email, url)),
      onPasswordReset: async ({ user }, request) => {
        // A reset from the emailed link proves the inbox. An account never confirmed (made before 16 Dec, maybe by a
        // stranger with this email) is taken over as by Create account's link: it is not a new account, and its owner
        // has no other way back in where Create account sends nothing. On a new copy with nobody yet it would be the
        // first account, so the set-up code is needed here too; without it the account stays unconfirmed.
        // The new password and the sign-out are already written. Whether this copy lets a reset confirm an account was
        // read before them (the before hook, `resetTakesOver`); a takeover that fails is reported, and the rest still
        // runs, so nobody signed in before keeps a way in through a session or an assistant.
        let takenOver: TakenOver = NOTHING_TAKEN_OVER;
        if (request && resetTakesOver.get(request)) {
          takenOver = await takeOver(db, user.id).catch((error: unknown) => {
            reportError(error, { where: 'api', route: '/api/auth/reset-password' });
            return NOTHING_TAKEN_OVER;
          });
        }
        // A backstop: the library has signed every session out already.
        await db.delete(authSessions).where(eq(authSessions.userId, user.id));
        // As the person's other devices are signed out, so are their AI assistants.
        const disconnected = takenOver.tookOver ? takenOver.assistants : await disconnectEveryAssistant(db, user.id);
        if (withMail) send(emails.passwordChanged(user.email, appUrl, disconnected, takenOver.tookOver ? takenOver : undefined));
      },
      onExistingUserSignUp: async ({ user }) => {
        if (withMail) send(emails.alreadyHaveAccount(user.email, appUrl));
      },
    },
    emailVerification: {
      // None are sent: email sign-ups confirm by choosing the password from their link (sign-up-by-link.ts), and a
      // network that does not confirm the email makes no account (`validateUserInfo`).
      sendOnSignUp: false,
      // A password sign-in to an account never confirmed sends nothing: the screen asks Create account for a link.
      sendOnSignIn: false,
      // No confirmation link is sent; one sent before opens Create account (the before hook), never a session.
      autoSignInAfterVerification: false,
      expiresIn: DAY,
    },
    socialProviders: {
      ...(networks.google ? { google: networks.google } : {}),
      ...(networks.github ? { github: networks.github } : {}),
      // Microsoft says an email is confirmed only for some accounts (the library reads `email_verified` and the verified
      // address lists); a sign-in it does not confirm makes no account here (`validateUserInfo`).
      ...(networks.microsoft ? { microsoft: { ...networks.microsoft, tenantId: 'common', requireEmailVerification: withMail } } : {}),
      ...(networks.twitter ? { twitter: networks.twitter } : {}),
      ...(networks.linkedin ? { linkedin: networks.linkedin } : {}),
    },
    account: {
      // A network that confirms the email signs the person in to the account that email already has.
      // No network is trusted beyond that, so an unconfirmed address never joins someone's account.
      // Never into an account whose email is not confirmed yet: the library's own rule (its switch is deprecated in
      // 1.7.27 and the rule becomes unconditional next), held by test/network-sign-in-linking.test.ts across upgrades.
      // A confirmed account's password was always chosen from its email's link (sign-up-by-link.ts), a reset or
      // Settings, so it is the email owner's own.
      accountLinking: { enabled: true },
      encryptOAuthTokens: true,
    },
    // Reset links are stored hashed, so a copy of the database cannot be used to reset a password.
    verification: { storeIdentifier: 'hashed' },
    rateLimit: {
      enabled: config.rateLimit,
      storage: 'database',
      window: 60,
      max: 100,
      customRules: {
        '/sign-in/email': { window: 60, max: 5 },
        '/sign-up/email': { window: 60, max: 5 },
        '/sign-up/start': { window: 60, max: 5 },
        '/sign-up/peek': { window: 60, max: 10 },
        '/sign-up/finish': { window: 60, max: 5 },
        '/request-password-reset': { window: 60, max: 3 },
        '/send-verification-email': { window: 60, max: 3 },
        '/change-password': { window: 60, max: 5 },
        ...ASSISTANT_TOKEN_ROUTES,
      },
    },
    disabledPaths: UNUSED_PATHS,
    // A sign-in that fails at a network comes back to our own sign-in screen with a code, never to the library's own page.
    onAPIError: { errorURL: `${appUrl}/sign-in` },
    user: {
      /**
       * The one place that decides who may create an account, for email and
       * for every network. Signing in, and adding a network to an account a
       * person already has, are never stopped here.
       */
      validateUserInfo: async ({ user, source }, context) => {
        if (source.action !== 'create-user') return;
        // A network that did not confirm the email makes no account: anyone can give a network someone else's address,
        // and the account would be theirs before the owner ever saw it. Create account with the email instead.
        if (source.method !== 'email-password' && !user.emailVerified) return { error: NETWORK_EMAIL_UNCONFIRMED };
        if (config.signUps === 'open') return (await hostedSignupsHavePlan(db, appUrl, billingMode)) ? undefined : { error: SIGN_UPS_CLOSED };
        if (config.signUps === 'closed') return { error: SIGN_UPS_CLOSED };
        // On a copy that sends email, the copy closes once someone has confirmed their email. Until then the
        // code can be used again, so a first try with a mistyped email is not the end of the road.
        const confirmedOnly = withMail;
        if ((await countPeople(db, { confirmedOnly })) > 0) return { error: SIGN_UPS_CLOSED };
        const pass = readPass(config.secret, cookieFrom(context.headers?.get('cookie'), PASS_COOKIE));
        if (!pass || !(await useFirstPersonCode(db, pass, { confirmedOnly }))) return { error: NEEDS_SETUP_CODE };
        // Whoever holds the code runs this copy. Any earlier try that was never confirmed is removed.
        await forgetUnconfirmedPeople(db);
        offerNewCode();
      },
    },
    databaseHooks: {
      user: {
        create: {
          // Every person gets their account the moment they exist, so no request ever finds a person without one.
          // In "first person only" a person exists only after the code from the log was used, so they run this copy
          // and take the drafts written before sign-in existed. On any other setting nobody does.
          after: async (user) => {
            await ensureAccountFor(db, user.id, { takeEarlierDrafts: config.signUps === 'first-person', freePlanEnrolled });
            // Made by a network that confirmed the email. One made from the emailed link is not confirmed yet here:
            // its welcome waits until its password is in (sign-up-by-link.ts).
            if (withMail && user.emailVerified) send(emails.welcome(user.email, appUrl));
          },
        },
      },
      // Every way to sign in ends here: a password, a network, Create account's link, a changed password's new session.
      session: {
        create: {
          // Not awaited, and it never throws: an email never delays or stops a sign-in.
          after: async (session, context) => {
            if (!withMail) return;
            const withNetwork = context?.path === '/callback/:id' || context?.path === '/sign-in/social';
            void newSignIn(db, session, withNetwork)
              .then((found) => found && send(emails.newSignIn(found.email, { ...found, appUrl })))
              .catch(() => log('[api] A new sign-in could not be checked for its email.'));
          },
        },
      },
      // A person's first way to sign in (a password, or a network) is how their account was made: counted once.
      account: {
        create: {
          // Not awaited: a slow read for analytics never delays a sign-up. It never throws.
          after: async (method) => {
            void reportAccountCreated(db, method.userId, { id: method.id, providerId: method.providerId });
          },
        },
      },
    },
    hooks: {
      // Changing a password always signs out the other devices, whatever the caller asked for.
      before: createAuthMiddleware(async (context) => {
        const body = (context.body ?? {}) as Record<string, unknown>;
        // Changing a password always signs out the other devices, whatever the caller asked for.
        // With mail, only a stranger's session, or one from before 16 Dec, can be on an account never confirmed. Its
        // password and its ways to sign in are for the email's owner to choose (Create account's link or a reset):
        // a network added now would outlive the owner's takeover. Without mail nobody confirms, so nothing is refused.
        // Before the library writes the new password and signs everyone out (which would hide who ever signed in), read
        // whether this reset may confirm an account never confirmed; onPasswordReset gets the answer by its request.
        if (context.path === '/reset-password' && context.request) {
          resetTakesOver.set(context.request, await resetMayTakeOver(config.signUps, () => countPeople(db, { confirmedOnly: true })));
        }
        if (withMail && (context.path === '/change-password' || context.path === '/link-social')) {
          const caller = await getSessionFromCtx(context);
          if (caller && !caller.user.emailVerified) throw new APIError('FORBIDDEN', { message: NOT_YOURS_YET });
        }
        if (context.path === '/change-password') return { context: { body: { ...body, revokeOtherSessions: true } } };
        if (context.path === '/device/code') return { context: { body: await commandLineCodeRequest(context.request, body) } };
        // An app that registers itself names only return addresses Builtiz sends codes to: web hosts, this computer,
        // or its own link in a form that stays here (assistants.ts `addressOf`).
        if (context.path === '/oauth2/register') {
          const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((uri): uri is string => typeof uri === 'string') : [];
          if (!allPlacesAllowed(uris)) {
            throw new APIError('BAD_REQUEST', { error: 'invalid_redirect_uri', error_description: 'Builtiz sends sign-ins only to web addresses, this computer, or an app link in its standard form.' });
          }
        }
        // A sign-in link the browser opens goes back without the screen only to the place the person saw and
        // allowed: a place Builtiz will not send codes to, or another place than the one allowed, shows the
        // permission screen, which says why or asks again. Only the browser's own request is checked: Allow re-enters
        // the library's authorize from inside the consent, and that must give the code.
        const fromBrowser = context.request ? new URL(context.request.url).pathname.endsWith('/oauth2/authorize') : false;
        if (context.path === '/oauth2/authorize') {
          const asked = (context.query ?? {}) as Record<string, unknown>;
          // Builtiz has one resource, the MCP server. An app that names none (MCP before 2025-06-18) means it: without
          // this its token has no audience, the MCP server refuses it, and the app asks the person to sign in again
          // right after Allow. One that names another is still refused by the library.
          const named = asked.resource !== undefined && asked.resource !== '';
          const query = named ? asked : { ...asked, resource: config.mcpUrl };
          const redirect = typeof query.redirect_uri === 'string' ? query.redirect_uri : undefined;
          const clientId = typeof query.client_id === 'string' ? query.client_id : undefined;
          if (fromBrowser && redirect && clientId) {
            const refused = addressOf(redirect) === undefined;
            const session = refused ? null : await getSessionFromCtx(context).catch(() => null);
            if (refused || (session && !(await samePlaceAsAllowed(db, session.user.id, clientId, redirect)))) {
              return { context: { query: { ...query, prompt: 'consent' } } };
            }
          }
          if (!named) return { context: { query } };
        }
        // With mail, an account is made only from its email's link (sign-up-by-link.ts). A sign-up that brings its own
        // password would let anyone leave one on an email they do not own.
        if (withMail && context.path === '/sign-up/email') {
          throw new APIError('BAD_REQUEST', { message: 'Create your account with your email. Builtiz sends a link to choose your password. Nothing was created.' });
        }
        // No confirmation link is sent any more (`sendOnSignUp`, and its route is closed). One sent before opens Create
        // account, which sends a link that makes the account, or takes an older unconfirmed one over.
        if (context.path === '/verify-email') throw context.redirect(`${appUrl}/create-account`);
        // Where an emailed link leads is ours to say, never the caller's: a stranger must not be able to send a
        // real Builtiz email whose link opens anywhere they choose.
        if (context.path === '/request-password-reset') return { context: { body: { ...body, redirectTo: `${appUrl}/new-password` } } };
        if (context.path === '/sign-up/email' || context.path === '/sign-in/email') {
          return { context: { body: { ...body, callbackURL: `${appUrl}/sign-in` } } };
        }
        return;
      }),
      after: createAuthMiddleware(async (context) => {
        // An assistant counts as connected once its app collects its first key after Allow, not at Allow (Register, 9 Dec,
        // 19): Settings shows it, the person is emailed, and analytics counts it. A renewed key marks a row whose mark was
        // lost (a failure, or a key from an older API), so an app that only renews is never hidden; once marked, nothing
        // changes. The mark may never fail the answer or hold it for the mail service.
        const grant = (context.body as { grant_type?: unknown } | undefined)?.grant_type;
        if (context.path === '/oauth2/token' && (grant === 'authorization_code' || grant === 'refresh_token' || grant === DEVICE_CODE_GRANT)) {
          const issued = keyHolder(context.context.returned);
          // No key leaves while no assistant of this app is on the person's account (review, 13 Dec): a renewal in
          // flight at a Disconnect can leave a live refresh token, and a key it made in the seconds before the next
          // Allow would pass for that Allow's own (`madeBeforeAllow` has a slack). The library has already rotated
          // the token; its answer is replaced by a refusal, so the app signs in again.
          // A check that cannot be made lets the key out: every call still reads the assistant's row, and a failed
          // answer here would cost a connected app its sign-in (its refresh token is already rotated).
          const connected = issued ? await hasLiveAssistant(db, issued.userId, issued.clientId).catch((error: unknown) => (reportError(error, { where: 'api', route: 'POST /api/auth/oauth2/token' }), true)) : true;
          if (issued && !connected) {
            throw new APIError('BAD_REQUEST', { error: 'invalid_grant', error_description: 'This AI assistant is no longer connected to Builtiz. Nothing was changed. Connect Builtiz again in your AI assistant.' });
          }
          if (issued) await markConnected({ db, mailer, config, log }, issued.userId, issued.clientId).catch((error: unknown) => reportError(error, { where: 'api', route: 'POST /api/auth/oauth2/token' }));
        }
        // A changed password is told to its owner, who may not be the one who changed it.
        if (context.path === '/change-password' && !(context.context.returned instanceof Error)) {
          const user = context.context.session?.user;
          // The library reads the password row, then writes it. If the account was taken over in between (its email's
          // owner chose a new password), the write lands nowhere and the caller is not the owner: the session the
          // library just made for them ends, and nothing is said to have changed.
          const newPassword = (context.body as { newPassword?: unknown } | undefined)?.newPassword;
          if (user && typeof newPassword === 'string') {
            // A check that cannot run counts as a failed one: the session ends either way.
            const isTheirs = async () => {
              const [method] = await db.select({ hash: authSignInMethods.password }).from(authSignInMethods).where(and(eq(authSignInMethods.userId, user.id), eq(authSignInMethods.providerId, 'credential')));
              return Boolean(method?.hash) && (await context.context.password.verify({ hash: method!.hash!, password: newPassword }));
            };
            if (!(await isTheirs().catch(() => false))) {
              const token = (context.context.returned as { token?: unknown } | undefined)?.token;
              if (typeof token === 'string') await db.delete(authSessions).where(eq(authSessions.token, token));
              throw new APIError('UNAUTHORIZED', { message: 'Your password was not changed: this account changed while you were changing it. Sign in again.' });
            }
          }
          // As the person's other devices are signed out, so are their AI assistants.
          const disconnected = user ? await disconnectEveryAssistant(db, user.id) : 0;
          if (withMail && user?.email) send(emails.passwordChanged(user.email, appUrl, disconnected));
        }
      }),
    },
  });
  /**
   * A terminal's request for a code: only Builtiz's own command line, for the MCP server alone, tied to nobody in
   * advance (the library would otherwise let the caller name the person the code is for). The library reads a form
   * body again from the request itself, so the request's own fields are checked, not only the parsed body. The app is
   * made here if it is not there yet.
   */
  async function commandLineCodeRequest(request: Request | undefined, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const form = request && /application\/x-www-form-urlencoded/i.test(request.headers.get('content-type') ?? '') ? new URLSearchParams(await request.clone().text()) : undefined;
    const all = (field: string): unknown[] => [...(form?.getAll(field) ?? []), ...(body[field] === undefined ? [] : [body[field]].flat())].filter((value) => value !== '');
    const refuse = (description: string) => new APIError('BAD_REQUEST', { error: 'invalid_request', error_description: description });
    if (all('client_id').length === 0 || all('client_id').some((value) => value !== COMMAND_LINE_CLIENT_ID)) {
      throw new APIError('BAD_REQUEST', { error: 'invalid_client', error_description: 'Only the Builtiz command line signs in with a code. Nothing was started.' });
    }
    if (all('user_id').length > 0) throw refuse('A code is for whoever allows it on Builtiz. Nothing was started.');
    if (all('resource').some((value) => value !== config.mcpUrl)) {
      throw new APIError('BAD_REQUEST', { error: 'invalid_target', error_description: `A code is only for ${config.mcpUrl}. Nothing was started.` });
    }
    await ensureCommandLineClient(db, config.mcpUrl);
    return { ...body, resource: config.mcpUrl };
  }

  // The library's own type names files deep inside it, which a build cannot refer to. Its plain form says the same routes.
  return library as unknown as SignIn;
}

export type SignIn = ReturnType<typeof betterAuth>;

/**
 * Who holds the key the library has just given, read from the answer it built: the person (`sub`) and the app (`azp`) in
 * the access token it signed. Read, not checked: it comes from the library in this process, never from the caller.
 * Nothing for an answer that is not a token (a refusal), or an access token that is not signed (none is, while every
 * token names the MCP server).
 */
export function keyHolder(returned: unknown): { userId: string; clientId: string } | undefined {
  const token = (returned as { access_token?: unknown } | null | undefined)?.access_token;
  if (typeof token !== 'string') return undefined;
  try {
    const claims = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown; azp?: unknown };
    return typeof claims.sub === 'string' && typeof claims.azp === 'string' ? { userId: claims.sub, clientId: claims.azp } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Writes the first-person code to the log when one is needed. At start it is run with `replace`, so every start of
 * a copy with nobody on it writes a fresh code: the person who runs it never has to find an old line or wait out an old code.
 */
export async function announceFirstPersonCode(
  { db, config, log = console.log }: Omit<SignInDeps, 'mailer'>,
  { replace = false } = {},
): Promise<void> {
  if (config.signUps !== 'first-person') return;
  const code = await makeFirstPersonCode(db, { replace, confirmedOnly: Boolean(config.mail) });
  if (code) {
    log(`[api] Nobody has an account on this copy of Builtiz yet. To create the first one, open ${config.appUrl}/set-up and enter this code: ${code}`);
  }
}
