import { analyticsFromEnv, analyticsOn, shutdownAnalytics, useAnalytics } from '@builtiz/analytics';
import { connectionSettings, createDb } from '@builtiz/db';
import { createQueue } from '@builtiz/queue';
import { watchDeletionReady } from './analytics-ready.js';
import { requireEnv } from './config.js';
import { closeErrorReports, errorReportsOn, isStopAbort, reportedJob, reportError, startErrorReports } from './error-reports.js';
import { FakeNetwork } from './fake-network.js';
import { HttpFakeNetwork } from './http-fake-network.js';
import { emailHeldNetwork } from './networks/held-email.js';
import { networkRouter, ownerTold } from './networks/network-router.js';
import { checkKeysAtStart } from './networks/keys-held.js';
import { loadNetworks } from './networks/networks.js';
import { emailFailedPosts } from './failed-posts-email.js';
import { emailLatePosts } from './late-posts-email.js';
import { emailNeedsReconnecting } from './networks/reconnect-email.js';
import { remindSignInsEnding } from './networks/sign-in-reminders.js';
import { endLapsedSignIns, recordUnreadableByKey, forgetOldProfiles, renewQuietSignIns } from './networks/social-accounts.js';
import { callLimitsOf } from './call-limit.js';
import { cappedMailer, emailCapsFromEnv, smtpMailer } from './sign-in/mailer.js';
import { forgetEndedUndoLinks, forgetOldAssistantActions } from './assistant-posting.js';
import { forgetSpentTokens, forgetUnallowedClients, forgetUnfinishedSignIns } from './assistants.js';
import { HEARTBEAT_SECONDS, recordRun, recordWorkerHeartbeat, startHeartbeat, startRun, SWEEP_SECONDS } from './job-runs.js';
import { checkPost, publishPost, type PublisherDeps } from './publisher.js';
import { emailPlans } from './billing/plan-email.js';
import { checkPlanModeAtStart, liveNeedsErrorReports, planHold } from './billing/plans.js';
import { loadBillingProvider } from './billing/paddle.js';
import { reconcilePlans, reportBillingAlarm, planSettleSweep, sweepBillingEvents, workBillingEvent, type BillingSweepMemory, type PlanCheckMemory } from './billing/billing-job.js';
import { privateBillingOutcome, workerJobLine } from './worker-job-privacy.js';
import { readPaused, refuseTransactionPooler, waitForDatabase } from './startup.js';
import { runSweepSteps, SWEEP_STEPS_JOB, SWEEP_STEPS_SECONDS, type SweepStep } from './sweep-steps.js';
import { startupErrorLine } from './startup-error.js';
import { KeysCannotRead } from './networks/secrets.js';
import { sayBillingMode } from './billing/billing-agree.js';
import { sweep } from './sweeper.js';
import { backUpFiles, removeOldBackups } from './media/backup.js';
import { checkUpload, removeDeletedFiles, sweepMedia } from './media/media.js';
import { postImageAddress } from './media/post-images.js';
import { mediaAddress, mediaHostFromEnv } from './media/media-host.js';
import { storageFromEnv } from './media/storage.js';
import { videoConverterFromEnv } from './media/video-converter.js';
import { checkVideo } from './media/video.js';

/**
 * The always-on publishing worker. Same image as the API, different command.
 * Connects to Postgres directly (not through a transaction pooler).
 *
 * PUBLISH_CONCURRENCY: posts one worker sends at once (default 10).
 * PUBLISHING_PAUSED=on: claim nothing, for a restore or an incident (docs/backup-and-restore.md). `readPaused`, startup.ts.
 */
async function main(): Promise<void> {
  const databaseUrl = requireEnv('DATABASE_URL');
  refuseTransactionPooler(databaseUrl);
  const concurrency = Number(process.env.PUBLISH_CONCURRENCY ?? 10);
  if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error('PUBLISH_CONCURRENCY must be a whole number of 1 or more.');
  const paused = readPaused(process.env.PUBLISHING_PAUSED);
  // Errors no job expected, reported to Sentry, only with SENTRY_DSN (the hosted copy's production); off otherwise.
  await startErrorReports(process.env, 'worker');
  // What posting does, counted at PostHog, only with POSTHOG_KEY and the two keys that delete there (the hosted copy's
  // production); off otherwise. And only while the API has said it can delete there (analytics-ready.ts).
  let deletionReady = () => false;
  useAnalytics(analyticsFromEnv(process.env, undefined, { allowed: () => deletionReady() }));

  // One connection per post in flight, plus two for the check and the sweeper.
  const { db, pool } = createDb(databaseUrl, concurrency + 2, 'builtiz-worker');
  const readyWatch = analyticsOn() ? watchDeletionReady(db) : undefined;
  if (readyWatch) deletionReady = readyWatch.ready;
  const { connectionString, ssl } = connectionSettings(databaseUrl);
  // The host may start this worker before the API's pre-deploy step has migrated the database.
  const queue = await waitForDatabase({
    db,
    connect: () =>
      createQueue(connectionString, {
        role: 'worker',
        ...(ssl ? { ssl } : {}),
        pollingIntervalSeconds: 1,
        publishConcurrency: concurrency,
        applicationName: 'builtiz-worker-queue',
      }),
  });
  // A post with a social account goes to that account's network. A post with none goes to Builtiz's test
  // network: in memory, or the out-of-process one the load test runs when FAKE_NETWORK_URL is set.
  const fakeNetworkUrl = process.env.FAKE_NETWORK_URL;
  const networks = await loadNetworks();
  await checkPlanModeAtStart(db, networks.billing);
  // Live billing's alarms reach a person only through error reports: no start without them.
  liveNeedsErrorReports(networks.billing, errorReportsOn());
  // With mail settings and the web app's address, the owner is emailed once when a social account needs
  // reconnecting. Without them the app alone says so.
  const { SMTP_URL: smtpUrl, MAIL_FROM: mailFrom, APP_URL: appUrl } = process.env;
  // And reminded before a sign-in that only they can renew (LinkedIn's) ends.
  let remind: (() => Promise<number>) | undefined;
  // And told, once a sweep, when it stopped posts that were more than 24 hours late.
  let tellLate: PublisherDeps['tellLate'];
  // And told of posts that failed, and of a plan that is about to stop covering posts, after each sweep.
  let tellFailed: (() => Promise<number>) | undefined;
  let tellPlans: (() => Promise<number>) | undefined;
  if (appUrl && !/^https?:\/\/[^/]+$/.test(appUrl)) console.log('[worker] APP_URL has a path: the reconnect email is off. Set it to the web app\'s address with no path.');
  else if (smtpUrl && mailFrom && appUrl) {
    // The same caps as the API's emails, on the same count (mailer.ts).
    const mailer = cappedMailer(smtpMailer(smtpUrl, mailFrom, new URL(appUrl).origin), callLimitsOf(db), emailCapsFromEnv(process.env), (reached) => reportError(reached, { where: 'worker', route: 'email-cap', each: true }));
    remind = () => remindSignInsEnding(db, mailer, new URL(appUrl).origin);
    tellLate = (late) => emailLatePosts(db, mailer, new URL(appUrl).origin, late);
    tellFailed = () => emailFailedPosts(db, mailer, new URL(appUrl).origin);
    const { billing } = networks;
    if (billing) tellPlans = () => emailPlans(db, mailer, new URL(appUrl).origin, billing);
    networks.onNeedsReconnecting = (socialAccountId) => void emailNeedsReconnecting(db, mailer, new URL(appUrl).origin, socialAccountId);
    // The owner of this copy hears once when Builtiz's own account at a network cannot post (X out of credit).
    const owner = process.env.OWNER_EMAIL?.trim();
    if (owner) networks.onHeld = (held, detail) => emailHeldNetwork(mailer, { to: owner, network: held, detail });
  }
  // The keys must read the sign-ins already stored, or the start stops here, before any post is taken: a wrong
  // TOKEN_KEYS is a setting to put right, never a reason to send a person to reconnect.
  await checkKeysAtStart(db, 'worker', networks.keys);
  if (!networks.keys) console.log('[worker] TOKEN_KEYS is not set: posts for social accounts wait on hold until it is');
  // Read before the first post is taken: a post with images reads its files from here.
  const storage = storageFromEnv();
  networks.storage = storage;
  // Threads fetches a post's images from the web app's address, which passes the call to the API.
  if (appUrl && /^https?:\/\/[^/]+$/.test(appUrl) && networks.keys) networks.imageAddress = postImageAddress(new URL(appUrl).origin, networks.keys);
  else if (storage) console.log('[worker] APP_URL (with no path) or TOKEN_KEYS is not set: posts with images wait for Threads, which fetches them from that address');
  // TikTok fetches a post's files from the media host (media/media-host.ts), after it has taken the post.
  const mediaHost = mediaHostFromEnv(process.env.MEDIA_HOST);
  if (mediaHost && networks.keys) networks.mediaAddress = mediaAddress(mediaHost, networks.keys);
  else if (storage) console.log('[worker] MEDIA_HOST or TOKEN_KEYS is not set: posts with files wait for TikTok, which fetches them from that host');
  const network = networkRouter(db, networks, fakeNetworkUrl ? new HttpFakeNetwork(fakeNetworkUrl) : new FakeNetwork());
  const holdFor = planHold(networks.billing);
  // Set once a stop begins: the abort the stop itself causes is not reported as an error; anything else is, the
  // queue's own errors while it shuts down included, on purpose: a stop that fails is worth seeing, and at most 10 a
  // minute from one job leave.
  let stopping = false;
  const deps: PublisherDeps = { db, network, queue, paused: () => paused, stopping: () => stopping, ...(holdFor ? { holdFor } : {}), ...(tellLate ? { tellLate } : {}) };
  const endedByStop = (error: unknown) => isStopAbort(stopping, error);

  await queue.startPublishWorker(async ({ postId }, signal) => {
    // Only the stop's own abort goes unreported; any other error, even one thrown while stopping, is reported.
    const result = await reportedJob('publish', () => publishPost(deps, postId, signal), (error) => isStopAbort(stopping, error, signal));
    if (result !== 'posted' && result !== 'skipped') console.log(workerJobLine({ job: 'publish', outcome: result }));
  });
  await queue.startCheckWorker(async ({ postId }, signal) => {
    const result = await reportedJob('check', () => checkPost(deps, postId, { signal }), (error) => isStopAbort(stopping, error, signal));
    console.log(workerJobLine({ job: 'check', outcome: result }));
  });
  // Uploaded images (STORAGE_ values set): each upload's job checks it and stores the one converted file.
  if (storage) {
    await queue.startMediaWorker(async ({ mediaId }) => {
      await reportedJob('media', () => checkUpload({ db, storage }, mediaId), endedByStop);
    });
  }
  // Videos (VIDEO_OFFERED on, with storage): each on its own queue, one at a time, converted by FFmpeg. Where a video
  // worker of its own runs (video-worker.ts), VIDEO_OFFERED stays unset here and this worker converts none.
  if (storage && networks.video) {
    const converter = await videoConverterFromEnv(process.env);
    await queue.startVideoWorker(async ({ mediaId }, signal) => {
      await reportedJob('video', () => checkVideo({ db, storage, converter }, mediaId, signal), (error) => isStopAbort(stopping, error, signal));
    });
  }
  // The payment provider's webhooks (BILLING on): each recorded event's job reads the provider and applies its state.
  const paddle = loadBillingProvider(process.env, networks.billing?.mode);
  const billingDeps = paddle && networks.billing ? { db, queue, billing: networks.billing, provider: paddle.provider } : undefined;
  if (billingDeps) {
    await queue.startBillingWorker(async ({ billingEventId }) => {
      // A "try again" (Paddle busy, a post being changed) is expected: logged, thrown for the queue's retry, not
      // reported. What needs a person (a refused key, a second subscription, one with no account, an event set aside
      // for good, a price Builtiz does not sell) the job reports itself.
      const result = await reportedJob('billing', () => privateBillingOutcome(() => workBillingEvent(billingDeps, billingEventId)), endedByStop);
      console.log(workerJobLine({ job: 'billing', outcome: result.outcome }));
      if (result.retry) throw result.retry;
    });
  }
  // Billing's alarms reach a person only through Sentry: without it they are lines in this log.
  if (billingDeps && !errorReportsOn()) console.error('[worker] BILLING is on and SENTRY_DSN is not set or not readable: billing alarms are only written to this log');
  const billingSeen: BillingSweepMemory = { stuck: new Set(), abandoned: new Set() };
  /** Settles the accounts a sweep finds, going round those with a hold ahead a batch a sweep (`planSettleSweep`). */
  const billing = networks.billing;
  const settlePlans = billing ? planSettleSweep({ db, queue, billing }, (error) => reportError(error, { where: 'worker', route: 'billing' })) : undefined;
  const plansSeen: PlanCheckMemory = { checked: new Map(), unread: new Set(), unsettled: new Set(), failing: new Map(), keyRefused: false };
  let lastPruned = 0;
  // BILLING as this worker reads it, said through the database at start and with every sweep: the status check fails
  // while the API says another (billing/billing-agree.ts), since plans are then never applied and nothing else says so.
  const billingMode = networks.billing?.mode ?? 'off';
  await sayBillingMode(db, 'worker', billingMode);
  // What runs every 5 minutes after the sweep for stuck posts. Each step is guarded (sweep-steps.ts): one that throws
  // is reported and the rest still run, and the steps are recorded as run only when each finished.
  const steps: SweepStep[] = [
    {
      // Sign-ins nobody used for 25 days are renewed here, so they never run out.
      name: 'sign-in renewals',
      run: async () => {
        const quiet = await renewQuietSignIns(db, networks);
        if (quiet.renewed > 0 || quiet.ended > 0) console.log(`[worker] sign-ins renewed ${quiet.renewed}, ended ${quiet.ended}`);
        if (quiet.unread > 0) {
          console.error(`[worker] sign-ins due for renewal that the keys in TOKEN_KEYS cannot read, or that this worker may not store with its newest key: ${quiet.unread}. Their rows are left as they are.`);
          reportError(new KeysCannotRead(`${quiet.unread} sign-ins due for renewal were left as they are: the keys in TOKEN_KEYS cannot read them, or may not store`), { where: 'worker', route: 'token-keys' });
        }
      },
    },
    {
      // Counted at every sweep, whatever is due: connected accounts whose sign-in is stored under a key that is not
      // in TOKEN_KEYS. Not a failure of a step: said on its own by the status check, with the way out (status.ts),
      // for as long as it is so.
      name: 'sign-ins under a key that is not loaded',
      run: async () => {
        if (!networks.keys) return;
        await recordUnreadableByKey(db, networks.keys, (unread) => {
          console.error(`[worker] connected accounts whose sign-in is stored under a key that is not in TOKEN_KEYS: ${unread}`);
          reportError(new KeysCannotRead(`${unread} stored sign-ins are under a key that is not in TOKEN_KEYS`), { where: 'worker', route: 'token-keys' });
        });
      },
    },
    {
      // What Builtiz keeps of a YouTube channel, not read again for 30 days (`profileDays`): its name and picture, and
      // for an account no longer connected (disconnected, or removed at Google) its sign-in and ID too.
      name: 'old account details',
      run: async () => {
        const forgotten = await forgetOldProfiles(db, networks);
        if (forgotten > 0) console.log(`[worker] social accounts whose details were past their days, forgotten: ${forgotten}`);
      },
    },
    {
      // Sign-ins past their end date (LinkedIn's 60 days): their posts go on hold before any comes due.
      name: 'sign-ins past their end date',
      run: async () => {
        const lapsed = await endLapsedSignIns(db, networks);
        if (lapsed > 0) console.log(`[worker] sign-ins that reached their end date: ${lapsed}`);
      },
    },
    {
      // AI assistants allowed whose app never collected its sign-in: first, so their app can then go as unallowed.
      name: 'assistant sign-ins never finished',
      run: async () => {
        const unfinished = await forgetUnfinishedSignIns(db);
        if (unfinished > 0) console.log(`[worker] assistants whose app never finished signing in, removed: ${unfinished}`);
      },
    },
    {
      // Apps that registered themselves for an AI assistant sign-in and that nobody allowed within a day.
      name: 'assistant apps nobody allowed',
      run: async () => {
        const strays = await forgetUnallowedClients(db);
        if (strays > 0) console.log(`[worker] assistant apps nobody allowed, removed: ${strays}`);
      },
    },
    {
      name: 'spent assistant tokens',
      run: async () => {
        const spent = await forgetSpentTokens(db);
        if (spent > 0) console.log(`[worker] spent assistant tokens removed: ${spent}`);
      },
    },
    {
      // Records of what assistants did, past what the daily limit and an activity list read, and ended Undo links.
      // Once an hour: the records have no index by time alone, and nothing waits on either. A run that failed is
      // tried again at the next sweep.
      name: 'old assistant records',
      run: async () => {
        if (Date.now() - lastPruned < 3_600_000) return;
        const old = await forgetOldAssistantActions(db);
        const ended = await forgetEndedUndoLinks(db);
        lastPruned = Date.now();
        if (old > 0 || ended > 0) console.log(`[worker] old assistant records removed: ${old}, ended undo links: ${ended}`);
      },
    },
    { name: 'billing setting said', route: 'billing', run: () => sayBillingMode(db, 'worker', billingMode) },
  ];
  if (settlePlans) {
    steps.push({ name: 'plans settled', route: 'billing', run: settlePlans });
  }
  if (billingDeps) {
    steps.push(
      {
        // Events whose job never finished (its retries spent while the provider was down): queued again, and reported.
        name: 'billing events not finished',
        route: 'billing',
        run: async () => {
          const swept = await sweepBillingEvents(db, queue, reportBillingAlarm, billingSeen, billingDeps.provider);
          if (swept.requeued > 0) console.error(`[worker] billing events queued again after their job did not finish: ${swept.requeued}`);
        },
      },
      {
        // Stored plans read from the provider again, so a webhook that never arrived cannot leave a plan wrong for good.
        name: 'plans read again',
        route: 'billing',
        run: async () => {
          const plans = await reconcilePlans(billingDeps, plansSeen);
          if (plans.applied > 0 || plans.failed > 0 || plans.unsettled > 0) console.error(`[worker] plans read from the payment provider again: ${plans.read}, behind and brought up to date: ${plans.applied}, not read: ${plans.failed}, posts still to settle: ${plans.unsettled}`);
        },
      },
    );
  }
  if (storage) {
    steps.push(
      {
        // Files: uploads never finished, images nothing has used for 30 days, then the stored files of what was deleted.
        name: 'files cleaned up',
        route: 'media',
        run: async () => {
          const files = await sweepMedia({ db, storage });
          const removed = await removeDeletedFiles({ db, storage });
          if (files.unfinished > 0 || files.unused > 0 || removed > 0) console.log(`[worker] unfinished uploads removed: ${files.unfinished}, unused images deleted: ${files.unused}, stored files removed: ${removed}`);
        },
      },
      {
        // The second copy (STORAGE_BACKUP_BUCKET set): once a night, files not yet copied; and copies whose 7 days ended.
        name: 'files copied to the backup',
        route: 'media',
        run: async () => {
          const copy = await backUpFiles({ db, storage });
          const ended = await removeOldBackups({ db, storage });
          if (copy.copied > 0 || copy.missing > 0 || ended > 0) console.log(`[worker] files copied to the backup bucket: ${copy.copied}, not in the main bucket: ${copy.missing}, still to copy: ${copy.finished ? 'none' : 'some'}, old copies removed: ${ended}`);
        },
      },
    );
  }
  steps.push({
    name: 'reminders before a sign-in ends',
    run: async () => {
      const reminded = (await remind?.()) ?? 0;
      if (reminded > 0) console.log(`[worker] reminders before a sign-in ends: ${reminded}`);
    },
  });
  steps.push({
    name: 'emails about failed posts',
    run: async () => {
      const told = (await tellFailed?.()) ?? 0;
      if (told > 0) console.log(`[worker] emails about failed posts: ${told}`);
    },
  });
  steps.push({
    name: 'emails about plans',
    route: 'billing',
    run: async () => {
      const told = (await tellPlans?.()) ?? 0;
      if (told > 0) console.log(`[worker] emails about plans: ${told}`);
    },
  });
  let resumeAt = 0;
  const sweepOnce = async () => {
    // The sweep for stuck posts, and its record, which the status check reads as "the clean-up check ran": first, and
    // recorded before anything else, so a slow or failing step after it never reads as posts left stuck.
    const began = Date.now();
    const result = await sweep(deps);
    await recordRun(db, 'sweep', SWEEP_SECONDS);
    // A sweep that ran out of time goes on, next time, from the first step it did not start: the same last steps
    // are never the ones left out every time.
    const order = [...steps.slice(resumeAt), ...steps.slice(0, resumeAt)];
    const outcome = await runSweepSteps(
      db,
      order,
      (step, error) => {
        if (!endedByStop(error)) reportError(error, { where: 'worker', route: step.route ?? `sweep: ${step.name}` });
      },
      { until: began + SWEEP_STEPS_SECONDS * 1000, now: Date.now },
    );
    resumeAt = outcome.notStarted.length > 0 ? steps.findIndex((step) => step.name === outcome.notStarted[0]) : 0;
    if (Object.values(result).some((n) => n > 0)) console.log(`[worker] sweep ${JSON.stringify(result)}`);
  };
  // Written once, at the first start: a step that fails from the very first sweep then ages like any other (status.ts).
  await startRun(db, SWEEP_STEPS_JOB, SWEEP_SECONDS);
  await queue.startSweeper(() => reportedJob('sweep', sweepOnce, endedByStop));
  // The status check reads this heartbeat to tell that the worker is alive.
  const stopHeartbeat = startHeartbeat(db, HEARTBEAT_SECONDS * 1000, (database) => recordWorkerHeartbeat(database, paused));
  console.log(`[worker] started: ${concurrency} at once${paused ? ', publishing paused' : ''}`);

  const shutdown = async (signal: string) => {
    console.log(`[worker] ${signal} received, finishing posts in flight`);
    stopping = true;
    // No beat starts from here; one already on its way is awaited below, beside the posts, before the database closes.
    const heartbeatStopped = stopHeartbeat();
    readyWatch?.stop();
    await queue.stop();
    await heartbeatStopped;
    // An email to the owner about a hold, sent beside its post: finished before the database closes, or its claim is kept and no email ever goes.
    await ownerTold();
    // The events of the posts just settled, last: posts first, then at most 5 seconds for analytics, before the
    // database closes (their gates read it). What is left after that is dropped and counted in the log.
    await shutdownAnalytics();
    // Error reports still waiting: at most 2 seconds, even when Sentry does not answer.
    await closeErrorReports();
    await pool.end();
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  console.error(startupErrorLine('worker', error));
  process.exit(1);
});
