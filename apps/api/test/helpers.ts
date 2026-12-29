import type { SwitchDeps } from '../src/analytics-switch.js';
import type { SandboxCheckoutProvider } from '../src/billing/provider.js';
import type { WebhookDeps } from '../src/billing/webhook.js';
import type { MailWebhookDeps } from '../src/mail-webhook.js';
import type { Storage } from '../src/media/storage.js';
import { accounts, authOneTimeCodes, authRateLimits, authUsers, createDb, draftTexts, drafts, posts, publishAttempts, runMigrations, storageDeletions, type Database, type DbHandle, type NewPost, type Post } from '@builtiz/db';
import { installQueue, type Queue } from '@builtiz/queue';
import type { INestApplication } from '@nestjs/common';
import request, { type Response as TestResponse } from 'supertest';
import { createApp } from '../src/app.module.js';
import { forgetRemembered } from '../src/call-limit.js';
import { settleKey } from '../src/networks/key-records.js';
import { sayKeys, sayStarted, type KeyService } from '../src/networks/keys-held.js';
import { readTokenKeys, type TokenKeys } from '../src/networks/secrets.js';
import { createNetworks } from '../src/networks/networks.js';
import type { Networks } from '../src/networks/social-accounts.js';
import { createSignIn } from '../src/sign-in/auth.js';
import type { SignInConfig } from '../src/sign-in/config.js';
import { memoryMailer } from '../src/sign-in/mailer.js';
import { and, eq, sql } from 'drizzle-orm';
import type { Claimed } from '../src/publisher.js';

export function testDatabaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Start Postgres (docker compose up -d) and set DATABASE_URL, as in .env.example.',
    );
  }
  return url;
}

/** Migrates, installs the queue, and empties the posts (attempts go with them) and every queued job. */
export async function freshDb(): Promise<DbHandle> {
  const url = testDatabaseUrl();
  await runMigrations(url);
  await installQueue(url);
  const handle = createDb(url, 12);
  await handle.db.execute(sql`truncate table ${posts} cascade`);
  await handle.db.execute(sql`delete from pgboss.job where name in ('publish-post', 'check-post')`);
  await startedWith(handle.db, readTokenKeys(TEST_TOKEN_KEYS));
  return handle;
}

/**
 * Synthetic connector race fixture: older workers could already have several attempts in flight
 * on one account. Exercise the real prepare, arm, send and record paths from that state.
 * Current claims serialize these sends. Exercise those separately through claimPost or publishPost.
 */
export async function seedInFlight(handle: DbHandle, postId: string): Promise<Claimed> {
  return handle.db.transaction(async tx => {
    const [post] = await tx.update(posts).set({ status: 'publishing', attempts: 1 })
      .where(and(eq(posts.id, postId), eq(posts.status, 'scheduled'), eq(posts.attempts, 0), sql`${posts.publishAt} <= now()`))
      .returning();
    if (!post?.socialAccountId || post.restoredAt || post.notBefore) throw new Error('Expected a fresh, due connector test post');
    const [attempt] = await tx.insert(publishAttempts).values({ postId }).returning();
    return { post, attemptId: attempt!.id };
  });
}

/**
 * A post straight in the table, as the publishing engine's tests need it: every post belongs to an account
 * and comes from a draft, so this makes both (a fresh account unless one is named) with the post's text.
 */
export async function seedPost(
  handle: DbHandle,
  values: Omit<NewPost, 'accountId' | 'draftId'> & { accountId?: string },
): Promise<Post> {
  const accountId = values.accountId ?? (await handle.db.insert(accounts).values({}).returning())[0]!.id;
  const [draft] = await handle.db.insert(drafts).values({ accountId }).returning();
  await handle.db.insert(draftTexts).values({ draftId: draft!.id, text: values.text });
  const [post] = await handle.db.insert(posts).values({ ...values, accountId, draftId: draft!.id }).returning();
  return post!;
}

/** Writes a draft through the API and schedules it, as a person pressing Schedule does. Answers the post. */
export async function schedulePost(
  person: Pick<TestPerson, 'agent'>,
  input: { text: string; publishAt: Date; title?: string },
): Promise<{ id: string; draftId: string; state: string; publishAt: string }> {
  const draft = await person.agent.post('/api/drafts').send({ title: input.title ?? '', text: input.text }).expect(201);
  const post = await person.agent
    .post(`/api/drafts/${draft.body.id}/schedule`)
    .send({ revision: draft.body.revision, publishAt: input.publishAt.toISOString() })
    .expect(201);
  return post.body.posts[0];
}

/**
 * Makes two changes to the same row meet: holds the rows `lock` names until both runs wait for them, then lets go. Two
 * runs merely started together rarely meet, so a test of a claim passes with the claim taken out.
 */
export async function collide<T>(handle: DbHandle, lock: string, run: () => Promise<T>): Promise<[T, T]> {
  const holder = await handle.pool.connect();
  try {
    await holder.query('begin');
    await holder.query(lock);
    const both = Promise.all([run(), run()]);
    await waitFor(async () => {
      const { rows } = await handle.pool.query('select count(*)::int as n from pg_stat_activity where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0');
      return rows[0].n >= 2 || undefined;
    }, 5000);
    await holder.query('rollback');
    return await both;
  } finally {
    holder.release();
  }
}

export async function waitFor<T>(check: () => Promise<T | undefined>, timeoutMs: number, stepMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`waitFor timed out after ${timeoutMs} ms`);
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/** Jobs queued for a post, read from pg-boss's table (tests only). */
export async function queuedJobs(handle: DbHandle, queue: string, postId: string): Promise<Array<{ state: string; startAfter: Date; lane: string | null }>> {
  const result = await handle.pool.query(
    `select state::text, start_after, singleton_key from pgboss.job where name = $1 and data->>'postId' = $2 order by created_on`,
    [queue, postId],
  );
  return result.rows.map((r: { state: string; start_after: Date; singleton_key: string | null }) => ({ state: r.state, startAfter: r.start_after, lane: r.singleton_key }));
}

// ---- Sign-in ----

export const TEST_APP_URL = 'http://builtiz.test';
export const TEST_PASSWORD = 'correct horse battery';
/** The MCP server's address in tests: a host of its own, as on the hosted copy (mcp.builtiz.com). */
export const TEST_MCP_URL = 'https://mcp.builtiz.test/mcp';

export interface TestPerson {
  /** Keeps this person's cookie, like their browser does. */
  agent: ReturnType<typeof request.agent>;
  email: string;
  userId: string;
  accountId: string;
}

export interface TestApp {
  app: INestApplication;
  mailer: ReturnType<typeof memoryMailer>;
  config: SignInConfig;
  /** A browser with no cookie yet. Sends the web app's own address as `origin`, as a real browser does. */
  browser(): ReturnType<typeof request.agent>;
  /** Creates an account through the API, confirms its email from the emailed link, and answers the signed-in person. */
  person(email?: string): Promise<TestPerson>;
  /** The newest link emailed to an address, as a path the API can be asked for. */
  linkSentTo(email: string): string;
  close(): Promise<void>;
}

/** A key for tests only, in the form TOKEN_KEYS takes. */
export const TEST_TOKEN_KEYS = `test:${Buffer.alloc(32, 7).toString('base64')}`;

/**
 * Stands in for a start of the API and the worker with these keys, through the start's own writers: each service
 * says the keys it was given and the keys it started with (keys-held.ts), and only a start puts a key on record
 * (key-records.ts). The start's check is `refuseUnreadableKeys`, tested where it is the subject; here each name is
 * recorded whatever the tables hold, since tests leave rows of every kind behind.
 */
export async function startedWith(db: DbHandle['db'], keys: TokenKeys | undefined, services: KeyService[] = ['api', 'worker']): Promise<void> {
  for (const service of services) {
    await sayKeys(db, service, keys);
    await sayStarted(db, service, keys);
  }
  for (const id of keys?.ids() ?? []) await settleKey(db, keys!, id, async () => 'none');
}

/** Empties every sign-in table, and with them every account's drafts. */
export async function forgetEveryone(handle: DbHandle): Promise<void> {
  await handle.db.execute(sql`truncate table ${authUsers}, ${accounts}, ${authOneTimeCodes}, ${authRateLimits} cascade`);
}

/** The API as the tests use it: sign-ups open, email on (kept in memory), no limits unless a test turns them on. */
export async function testApp(
  handle: DbHandle,
  queue: Queue,
  options: { signIn?: Partial<SignInConfig>; proxySecrets?: string[]; networks?: Networks; mcpLimits?: { assistantPerMinute?: number; freePerMinute?: number; refusedTokensPerAddressPerMinute?: number; goneAssistantPerMinute?: number }; /** Calls a minute to the API's routes. Left out: not counted. `'default'`: the numbers the real API has. */ requestLimits?: { account: number; address: number } | 'default'; /** Keeps the counts of calls already in the database, as a restart does. */ keepCounts?: boolean; /** Keeps the status check's answer this long, as the real API does for 10 seconds. */ statusKeptMs?: number; analytics?: SwitchDeps; billingWebhook?: WebhookDeps; mailWebhook?: MailWebhookDeps; sandboxCheckout?: SandboxCheckoutProvider; supportEnabled?: boolean; storage?: Storage; videoPartBytes?: number; mediaHost?: string } = {},
): Promise<TestApp> {
  const config: SignInConfig = {
    appUrl: TEST_APP_URL,
    secret: 'a-secret-for-tests-only-0123456789abcdef',
    signUps: 'open',
    networks: {},
    mail: { smtpUrl: 'smtp://unused.test', from: 'Builtiz <hello@builtiz.test>' },
    rateLimit: false,
    mcpUrl: TEST_MCP_URL,
    ...options.signIn,
  };
  const mailer = memoryMailer();
  // A new API is a new process: it remembers no refusal. The counts in the database go too, unless the test is about a restart.
  forgetRemembered(handle.db);
  if (!options.keepCounts) await handle.db.execute(sql`truncate table call_limits`);
  const testNetworks = options.networks ?? createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS });
  const signIn = createSignIn({ db: handle.db, config, mailer, billingMode: testNetworks.billing?.mode ?? 'off', log: () => undefined });
  await startedWith(handle.db, testNetworks.keys);
  const app = await createApp({ db: handle.db, queue, signIn, signInConfig: config, mailer, networks: testNetworks, ...(options.supportEnabled ? { supportEnabled: true } : {}), ...(options.proxySecrets ? { proxySecrets: options.proxySecrets } : {}), ...(options.mcpLimits ? { mcpLimits: options.mcpLimits } : {}), ...(options.statusKeptMs ? { statusKeptMs: options.statusKeptMs } : {}), ...(options.requestLimits === 'default' ? {} : { requestLimits: options.requestLimits ?? ('off' as const) }), ...(options.analytics ? { analytics: options.analytics } : {}), ...(options.mailWebhook ? { mailWebhook: options.mailWebhook } : {}), ...(options.billingWebhook ? { billingWebhook: options.billingWebhook } : {}), ...(options.sandboxCheckout ? { sandboxCheckout: options.sandboxCheckout } : {}), ...(options.storage ? { storage: options.storage } : {}), ...(options.videoPartBytes ? { videoPartBytes: options.videoPartBytes } : {}), ...(options.mediaHost ? { mediaHost: options.mediaHost } : {}) });
  await app.init();
  let people = 0;

  const browser = () => {
    const agent = request.agent(app.getHttpServer());
    agent.set('origin', config.appUrl);
    for (const secret of options.proxySecrets?.slice(0, 1) ?? []) agent.set('x-builtiz-proxy-secret', secret);
    return agent;
  };
  const linkSentTo = (email: string) => {
    const mail = mailer.sent.filter((sent) => sent.to === email).at(-1);
    const link = mail?.text.match(/https?:\/\/\S+/)?.[0];
    if (!link) throw new Error(`No link was emailed to ${email}.`);
    const url = new URL(link);
    return `${url.pathname}${url.search}`;
  };

  return {
    app,
    mailer,
    config,
    browser,
    linkSentTo,
    async person(email = `person-${++people}-${Date.now()}@builtiz.test`) {
      const agent = browser();
      if (config.mail) {
        // Create account asks for the email; the emailed link's screen chooses the password and signs in.
        await agent.post('/api/auth/sign-up/start').send({ email }).expect(200);
        const token = new URL(linkSentTo(email), config.appUrl).searchParams.get('token');
        await agent.post('/api/auth/sign-up/finish').send({ token, password: TEST_PASSWORD }).expect(200);
      } else {
        await agent.post('/api/auth/sign-up/email').send({ email, password: TEST_PASSWORD, name: '' }).expect(200);
        // With no email to confirm, creating an account never signs in by itself.
        await agent.post('/api/auth/sign-in/email').send({ email, password: TEST_PASSWORD }).expect(200);
      }
      const me = await agent.get('/api/me').expect(200);
      return { agent, email, userId: me.body.user.id, accountId: me.body.accountId };
    },
    close: () => app.close(),
  };
}

/**
 * The database as a check of an upload sees it when its process dies right after the change that keeps the file is
 * committed: writing an upload's own file down to go (`uploads/…`) outside a transaction fails. Everything else,
 * transactions included, goes to the real database.
 */
export function diesAfterCommit(db: Database): Database {
  return new Proxy(db, {
    get(target, key, receiver) {
      if (key !== 'insert') return Reflect.get(target, key, receiver);
      return (table: Parameters<Database['insert']>[0]) => {
        const insert = target.insert(table);
        if (table !== storageDeletions) return insert;
        return new Proxy(insert, {
          get(builder, name, inner) {
            if (name !== 'values') return Reflect.get(builder, name, inner);
            return (values: { storageKey: string } | Array<{ storageKey: string }>) => {
              if ([values].flat().some((row) => String(row.storageKey).startsWith('uploads/'))) throw new Error('the process died after the commit');
              return builder.values(values as never);
            };
          },
        });
      };
    },
  });
}

/** What the person saw on the browser or command line consent screen. */
export async function consentReviewBody(
  person: TestPerson,
  endpoint: 'allow' | 'code',
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const query = endpoint === 'allow' ? { request: body.request } : { userCode: body.userCode };
  const shown = await person.agent.get(`/api/assistants/${endpoint}`).query(query).expect(200);
  const { accountId, accessVersion, connected, name, address } = shown.body;
  return { ...body, expectedAccountId: accountId, expectedVersion: accessVersion, expectedAccess: connected, expectedClient: { name, address } };
}

/** Reads the review and submits the person's choice. Use consentReviewBody directly for stale or racing reviews. */
export async function reviewedConsent(
  person: TestPerson,
  endpoint: 'allow' | 'code',
  body: Record<string, unknown>,
  status = 200,
): Promise<TestResponse> {
  return person.agent.post(`/api/assistants/${endpoint}/reviewed`).send(await consentReviewBody(person, endpoint, body)).expect(status);
}
