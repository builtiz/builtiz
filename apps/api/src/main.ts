import { analyticsFromEnv, analyticsOn, deleterFromEnv, shutdownAnalytics, useAnalytics } from '@builtiz/analytics';
import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { mediaHostFromEnv } from './media/media-host.js';
import { createApp } from './app.module.js';
import { markDeletionReady } from './analytics-ready.js';
import { sweepAnalyticsDeletions } from './analytics-switch.js';
import { port, requireEnv } from './config.js';
import { closeErrorReports, errorReportsOn, startErrorReports } from './error-reports.js';
import { sayBillingMode } from './billing/billing-agree.js';
import { checkKeysAtStart } from './networks/keys-held.js';
import { loadNetworks } from './networks/networks.js';
import { loadBillingProvider } from './billing/paddle.js';
import { CHECKOUT_READY, checkPlanModeAtStart, liveNeedsErrorReports } from './billing/plans.js';
import { parseProxySecrets } from './proxy-secret.js';
import { startRequestMetrics } from './request-metrics.js';
import { startupErrorLine } from './startup-error.js';
import { announceFirstPersonCode, createSignIn } from './sign-in/auth.js';
import { forgetEndedSignUps } from './sign-in/sign-up-by-link.js';
import { readSignInConfig } from './sign-in/config.js';
import { callLimitsOf } from './call-limit.js';
import { readMailWebhook } from './mail-webhook.js';
import { emailCapsFromEnv, memoryMailer, recipientKey, smtpMailer } from './sign-in/mailer.js';
import { mailFailureReporter, serviceMailer } from './sign-in/service-mailer.js';
import { storageFromEnv } from './media/storage.js';

async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  // Errors no route expected, reported to Sentry, only with SENTRY_DSN (the hosted copy's production); off otherwise.
  // Before the app is built: its filter is added only when reports are on.
  await startErrorReports(process.env, 'api');
  // Read first, so a bad value stops the start before anything connects.
  const proxySecrets = parseProxySecrets(process.env.PROXY_SECRETS);
  const signInConfig = readSignInConfig(process.env);
  const networks = await loadNetworks();
  // Where uploaded images are kept; none set: this copy runs text only.
  const storage = storageFromEnv();
  // Live billing's alarms reach a person only through error reports: no start without them.
  liveNeedsErrorReports(networks.billing, errorReportsOn());
  // What accounts do, counted at PostHog, only with POSTHOG_KEY (the hosted copy's production); off otherwise.
  useAnalytics(analyticsFromEnv());
  // A person is waiting on the API, so it gives up sooner than the worker does.
  const { db, pool } = createDb(databaseUrl, 5, 'builtiz-api', { connectionTimeoutMs: 2_000, queryTimeoutMs: 12_000 });
  // The keys must read the sign-ins already stored, or the start stops here: nothing is served on a wrong TOKEN_KEYS.
  await checkKeysAtStart(db, 'api', networks.keys);
  await checkPlanModeAtStart(db, networks.billing);
  // The API only sends jobs: it reaches Postgres through a transaction pooler, so it never supervises the queue.
  const { connectionString, ssl } = connectionSettings(databaseUrl);
  const queue = await createQueue(connectionString, { role: 'api', applicationName: 'builtiz-api-queue', ...(ssl ? { ssl } : {}) });
  // With no mail settings nothing asks for an email to be sent, so the mailer that only keeps them is never used.
  // At most so many emails an hour and a day, the worker's included; one over is logged and reported, never lost in silence.
  // One for the mailer and the mail service's webhook: they share its limit on repeats.
  const reportMailFailure = mailFailureReporter('api');
  const mailer = signInConfig.mail
    ? serviceMailer(smtpMailer(signInConfig.mail.smtpUrl, signInConfig.mail.from, signInConfig.appUrl), callLimitsOf(db), emailCapsFromEnv(process.env), 'api', reportMailFailure, (to, kind) => recipientKey(to, signInConfig.secret, kind))
    : memoryMailer();
  const signIn = createSignIn({ db, config: signInConfig, mailer, billingMode: networks.billing?.mode ?? 'off' });
  // With POSTHOG_KEY but a key that deletes missing, `analyticsFromEnv` counted nothing and said why.
  const deleter = deleterFromEnv(process.env);
  const paddle = loadBillingProvider(process.env, networks.billing?.mode);
  // The media address's host (media/media-host.ts): set only where a network fetches files from this API.
  const mediaHost = mediaHostFromEnv(process.env.MEDIA_HOST);
  const billingWebhook = paddle ? { db, queue, provider: paddle.provider, secrets: paddle.webhookSecrets } : undefined;
  const mailEvents = readMailWebhook(process.env, signInConfig.mail);
  // The sandbox already serves some test accounts. Checkout is a separate opt-in.
  const sandboxCheckout = (paddle?.provider.env === 'live' && CHECKOUT_READY)
    || (paddle?.provider.env === 'sandbox' && process.env.BILLING_SANDBOX_CHECKOUT?.trim() === 'on')
    ? paddle.provider
    : undefined;
  const app = await createApp({ db, queue, proxySecrets, statusKeptMs: 10_000, signIn, signInConfig, mailer, supportEnabled: process.env.SUPPORT_IN_APP === 'on', networks, analytics: { deleter }, ...(billingWebhook ? { billingWebhook } : {}), ...(mailEvents ? { mailWebhook: { db, ...mailEvents, reportFailure: reportMailFailure } } : {}), ...(sandboxCheckout ? { sandboxCheckout } : {}), ...(storage ? { storage } : {}), ...(mediaHost ? { mediaHost } : {}) });
  // Deletions at PostHog not yet accepted, or accepted this week (accounts turned off in Settings > Privacy, and
  // deleted accounts): asked again until PostHog says yes, then for 7 days. Once soon after start, so deploys an
  // hour apart cannot skip it, then hourly.
  setTimeout(() => void sweepAnalyticsDeletions(db, { deleter }), 2 * 60 * 1000).unref();
  setInterval(() => void sweepAnalyticsDeletions(db, { deleter }), 60 * 60 * 1000).unref();
  // Tells the worker, through the database, whether this API can delete at PostHog: the worker counts only while it
  // can (analytics-ready.ts). At start, then hourly.
  await markDeletionReady(db, deleter, analyticsOn());
  setInterval(() => void markDeletionReady(db, deleter, analyticsOn()), 60 * 60 * 1000).unref();
  // BILLING as this API reads it, said to the worker through the database: the status check fails while the two
  // differ (billing/billing-agree.ts). At start, then every 5 minutes as the worker does, so it is never read as a service that stopped, and an older copy's last word during a deploy is soon said over.
  const billingMode = networks.billing?.mode ?? 'off';
  await sayBillingMode(db, 'api', billingMode);
  setInterval(() => void sayBillingMode(db, 'api', billingMode), 5 * 60 * 1000).unref();
  await announceFirstPersonCode({ db, config: signInConfig }, { replace: true });
  // A code lasts 24 hours. A copy left waiting longer gets a new one without a restart.
  setInterval(() => void announceFirstPersonCode({ db, config: signInConfig }).catch(() => undefined), 60 * 60 * 1000).unref();
  // A Create account link that ran out takes its email with it (sign-up-by-link.ts).
  setInterval(() => void forgetEndedSignUps(db).catch(() => undefined), 60 * 60 * 1000).unref();

  const stopRequestMetrics = startRequestMetrics(app.getHttpServer());
  const shutdown = async (signal: string) => {
    console.log(`[api] ${signal} received, shutting down`);
    await app.close();
    stopRequestMetrics();
    await queue.stop();
    // Events of requests just finished: their gates read the database, so before it closes. At most 5 seconds.
    await shutdownAnalytics();
    // Error reports still waiting: at most 2 seconds, even when Sentry does not answer.
    await closeErrorReports();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  if (!networks.keys) console.log('[api] TOKEN_KEYS is not set: social accounts are turned off');
  await app.listen(port(), '0.0.0.0');
  console.log(`[api] listening on ${port()}`);
}

main().catch((error) => {
  console.error(startupErrorLine('api', error));
  process.exit(1);
});
