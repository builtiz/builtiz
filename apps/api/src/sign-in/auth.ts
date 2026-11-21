import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { authOneTimeCodes, authRateLimits, authSessions, authSignInMethods, authUsers, type Database } from '@builtiz/db';
import { betterAuth } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { ensureAccountFor } from './accounts.js';
import type { SignInConfig } from './config.js';
import { cookieFrom, countPeople, forgetUnconfirmedPeople, makeFirstPersonCode, PASS_COOKIE, readPass, useFirstPersonCode } from './first-person.js';
import { emails, type Email, type Mailer } from './mailer.js';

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

const DAY = 24 * 60 * 60;

/** Better Auth's own addresses this copy never uses. Closed, so there is less to attack. */
const UNUSED_PATHS = ['/update-user', '/delete-user', '/change-email', '/refresh-token', '/get-access-token', '/account-info'];

export interface SignInDeps {
  db: Database;
  config: SignInConfig;
  mailer: Mailer;
  log?: (line: string) => void;
}

/**
 * Sign-in, built on Better Auth: people, their passwords and networks, the
 * cookie, and the emails. Everything Builtiz decides itself is here in one
 * place: who may create an account, how long a sign-in lasts, which of the
 * library's addresses are open.
 */
export function createSignIn({ db, config, mailer, log = console.log }: SignInDeps): SignIn {
  const { appUrl, networks } = config;
  const withMail = Boolean(config.mail);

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
      schema: { user: authUsers, session: authSessions, account: authSignInMethods, verification: authOneTimeCodes, rateLimit: authRateLimits },
    }),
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
      // With mail, a new account confirms its email before the first sign-in. The library then also
      // answers a sign-up the same way whether or not the email has an account.
      requireEmailVerification: withMail,
      // Creating an account never signs in by itself. The library then answers every sign-up the same way, with or
      // without mail settings, so the answer never says whether the email already has an account.
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => send(emails.resetPassword(user.email, url)),
      onPasswordReset: async ({ user }) => {
        if (withMail) send(emails.passwordChanged(user.email));
      },
      onExistingUserSignUp: async ({ user }) => {
        if (withMail) send(emails.alreadyHaveAccount(user.email, `${appUrl}/sign-in`));
      },
    },
    emailVerification: {
      sendOnSignUp: withMail,
      sendOnSignIn: withMail,
      // Opening a confirmation link confirms the email and nothing more. If it also signed in, a link sent by a
      // stranger could sign a person in to the stranger's account without their noticing.
      autoSignInAfterVerification: false,
      expiresIn: DAY,
      sendVerificationEmail: async ({ user, url }) => send(emails.confirm(user.email, url)),
    },
    socialProviders: {
      ...(networks.google ? { google: networks.google } : {}),
      ...(networks.github ? { github: networks.github } : {}),
      // Microsoft does not say whether an email is confirmed, so a Microsoft sign-in confirms it with us.
      ...(networks.microsoft ? { microsoft: { ...networks.microsoft, tenantId: 'common', requireEmailVerification: withMail } } : {}),
      ...(networks.twitter ? { twitter: networks.twitter } : {}),
      ...(networks.linkedin ? { linkedin: networks.linkedin } : {}),
    },
    account: {
      // A network that confirms the email signs the person in to the account that email already has.
      // No network is trusted beyond that, so an unconfirmed address never joins someone's account.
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
        '/request-password-reset': { window: 60, max: 3 },
        '/send-verification-email': { window: 60, max: 3 },
        '/change-password': { window: 60, max: 5 },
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
      validateUserInfo: async ({ source }, context) => {
        if (source.action !== 'create-user') return;
        if (config.signUps === 'open') return;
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
            await ensureAccountFor(db, user.id, { takeEarlierDrafts: config.signUps === 'first-person' });
          },
        },
      },
    },
    hooks: {
      // Changing a password always signs out the other devices, whatever the caller asked for.
      before: createAuthMiddleware(async (context) => {
        const body = (context.body ?? {}) as Record<string, unknown>;
        // Changing a password always signs out the other devices, whatever the caller asked for.
        if (context.path === '/change-password') return { context: { body: { ...body, revokeOtherSessions: true } } };
        // Where an emailed link leads is ours to say, never the caller's: a stranger must not be able to send a
        // real Builtiz email whose link opens anywhere they choose.
        if (context.path === '/request-password-reset') return { context: { body: { ...body, redirectTo: `${appUrl}/new-password` } } };
        // Signing in with an unconfirmed email sends the confirmation link again, so it is covered too.
        if (context.path === '/sign-up/email' || context.path === '/send-verification-email' || context.path === '/sign-in/email') {
          return { context: { body: { ...body, callbackURL: `${appUrl}/sign-in?confirmed=1` } } };
        }
        return;
      }),
      after: createAuthMiddleware(async (context) => {
        // A changed password is told to its owner, who may not be the one who changed it.
        if (context.path === '/change-password' && withMail && !(context.context.returned instanceof Error)) {
          const email = context.context.session?.user.email;
          if (email) send(emails.passwordChanged(email));
        }
      }),
    },
  });
  // The library's own type names files deep inside it, which a build cannot refer to. Its plain form says the same routes.
  return library as unknown as SignIn;
}

export type SignIn = ReturnType<typeof betterAuth>;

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
