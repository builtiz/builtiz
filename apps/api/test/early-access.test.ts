import { EARLY_ACCESS_CONSENT } from '@builtiz/contracts';
import { earlyAccessLimits, earlyAccessSignups, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { EARLY_ACCESS_LIMITS, limitedAddress } from '../src/early-access.js';
import { freshDb, testApp, testDatabaseUrl, type TestApp } from './helpers.js';

/**
 * "Email me at launch": a public route, before Builtiz opens. Nobody is signed in. It keeps only the email address
 * and the sentence shown beside the field, answers the same whether or not the address was already there, and
 * slows down a script that sends many.
 */

const SECRET = 'a-proxy-secret-for-tests-only-0123456789';

let handle: DbHandle;
let queue: Queue;
let api: TestApp;

beforeAll(async () => {
  handle = await freshDb();
  queue = await createQueue(testDatabaseUrl(), { role: 'api' });
  // Behind the web app's proxy, as on the hosted copy: only then is the caller's address believed.
  api = await testApp(handle, queue, { proxySecrets: [SECRET] });
});
beforeEach(async () => {
  await handle.db.execute(sql`truncate table ${earlyAccessSignups}, ${earlyAccessLimits}`);
});
afterAll(async () => {
  await api.close();
  await queue.stop();
  await handle.pool.end();
});

/** A call from a browser on the site, through the proxy, from one caller's address. No cookie. */
function send(body: unknown, address = '203.0.113.7') {
  return request(api.app.getHttpServer())
    .post('/api/early-access')
    .set('x-builtiz-proxy-secret', SECRET)
    .set('x-builtiz-client-ip', address)
    .set('origin', api.config.appUrl)
    .send(body as object);
}

async function rows() {
  return handle.db.select().from(earlyAccessSignups);
}

describe('saving an email', () => {
  it('keeps the address, trimmed and in lower case, with the sentence shown beside the field', async () => {
    const answer = await send({ email: '  Maya@Example.COM ' });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.body).toEqual({ saved: true });
    const [row] = await rows();
    expect(row).toMatchObject({ email: 'maya@example.com', consentText: EARLY_ACCESS_CONSENT, notifiedAt: null });
    expect(row!.createdAt).toBeInstanceOf(Date);
  });

  it('keeps its own sentence, never one the caller sends', async () => {
    await send({ email: 'maya@example.com', consentText: 'Anything at all.' }).expect(200);
    const [row] = await rows();
    expect(row!.consentText).toBe(EARLY_ACCESS_CONSENT);
  });

  it('keeps the sentence an address agreed to: one already on the list keeps its own, a new one gets today\'s', async () => {
    // The sentence shown before 3 Dec 2026, when the list promised one email only.
    const earlier = 'Builtiz uses your email address only to email you once when it opens. To leave the list, write to hello@builtiz.com. Read the privacy policy.';
    expect(EARLY_ACCESS_CONSENT).not.toBe(earlier);
    expect(EARLY_ACCESS_CONSENT).toBe(
      'Builtiz emails you when it opens, and may ask you up to 3 short questions before then. To leave the list, write to hello@builtiz.com. Read the privacy policy.',
    );
    await handle.db.insert(earlyAccessSignups).values({ email: 'early@example.com', consentText: earlier });
    await send({ email: 'early@example.com' }).expect(200);
    await send({ email: 'new@example.com' }).expect(200);
    const kept = Object.fromEntries((await rows()).map((row) => [row.email, row.consentText]));
    expect(kept).toEqual({ 'early@example.com': earlier, 'new@example.com': EARLY_ACCESS_CONSENT });
  });

  it('answers the same for an address already on the list, and keeps one row with its first time', async () => {
    const first = await send({ email: 'maya@example.com' }).expect(200);
    const [before] = await rows();
    const again = await send({ email: 'MAYA@example.com' }).expect(200);
    expect(again.body).toEqual(first.body);
    const after = await rows();
    expect(after).toHaveLength(1);
    expect(after[0]!.createdAt).toEqual(before!.createdAt);
  });

  it('keeps one row when the same address arrives twice at once', async () => {
    const answers = await Promise.all([send({ email: 'race@example.com' }), send({ email: 'race@example.com' }, '203.0.113.8')]);
    expect(answers.map((answer) => answer.status)).toEqual([200, 200]);
    expect(await rows()).toHaveLength(1);
  });

  it('needs no sign-in', async () => {
    // `send` carries no cookie: the route is open, like the sign-in options.
    await send({ email: 'open@example.com' }).expect(200);
  });
});

describe('refusing what is not an email address', () => {
  it.each([
    ['nothing', {}],
    ['not text', { email: 42 }],
    ['empty', { email: '   ' }],
    ['no @', { email: 'maya.example.com' }],
    ['no dot after the @', { email: 'maya@example' }],
    ['a space inside', { email: 'maya smith@example.com' }],
    ['a NUL character', { email: 'maya\u0000@example.com' }],
    ['too long', { email: `${'a'.repeat(250)}@example.com` }],
  ])('%s: answers 400 with a sentence and saves nothing', async (_name, body) => {
    const answer = await send(body);
    expect(answer.status).toBe(400);
    expect(answer.body.message).toBe('Check this email address. Nothing was saved.');
    expect(await rows()).toHaveLength(0);
  });

  it('refuses a body that is not JSON in its own words', async () => {
    const answer = await request(api.app.getHttpServer())
      .post('/api/early-access')
      .set('x-builtiz-proxy-secret', SECRET)
      .set('origin', api.config.appUrl)
      .set('content-type', 'application/x-www-form-urlencoded')
      .send('email=maya@example.com');
    expect(answer.status).toBe(400);
    expect(answer.body.message).toBe('Check this email address. Nothing was saved.');
    expect(await rows()).toHaveLength(0);
  });

  it('is refused from any address but the app\'s (the proxy names the app for the site\'s own pages)', async () => {
    const answer = await request(api.app.getHttpServer())
      .post('/api/early-access')
      .set('x-builtiz-proxy-secret', SECRET)
      .set('origin', 'https://evil.test')
      .send({ email: 'maya@example.com' });
    expect(answer.status).toBe(403);
    expect(await rows()).toHaveLength(0);
  });

  it('through the proxy with no caller named, the caller\'s count is skipped: the proxy\'s address is everyone\'s', async () => {
    const unnamed = (email: string) => request(api.app.getHttpServer()).post('/api/early-access').set('x-builtiz-proxy-secret', SECRET).set('origin', api.config.appUrl).send({ email });
    for (let n = 0; n <= EARLY_ACCESS_LIMITS.perAddress; n += 1) expect((await unnamed(`maya-${n}@example.com`)).status).toBe(200);
    // A named caller is still counted, and cannot switch it off by sending the mark.
    const named = (email: string) => unnamed(email).set('x-builtiz-client-ip', '203.0.113.30').set('x-builtiz-address-unnamed', '1');
    for (let n = 0; n < EARLY_ACCESS_LIMITS.perAddress; n += 1) expect((await named(`noor-${n}@example.com`)).status).toBe(200);
    expect((await named('noor-last@example.com')).status).toBe(429);
  });

  it('is refused without the proxy, like every route on the hosted copy', async () => {
    const answer = await request(api.app.getHttpServer()).post('/api/early-access').send({ email: 'maya@example.com' });
    expect(answer.status).toBe(403);
    expect(await rows()).toHaveLength(0);
  });
});

describe('limits', () => {
  it('takes a set number of tries an hour from one address, then refuses with a wait, and other addresses still get in', async () => {
    for (let i = 0; i < EARLY_ACCESS_LIMITS.perAddress; i += 1) await send({ email: `p${i}@example.com` }).expect(200);
    const refused = await send({ email: 'one-more@example.com' });
    expect(refused.status).toBe(429);
    expect(refused.body.message).toBe('Builtiz got too many email addresses from here. Yours was not saved. Try again in 1 hour.');
    expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number(refused.headers['retry-after'])).toBeLessThanOrEqual(3600);
    expect((await rows()).map((row) => row.email)).not.toContain('one-more@example.com');
    await send({ email: 'someone-else@example.com' }, '198.51.100.20').expect(200);
  });

  it('counts tries that were refused for their address too, so guessing costs the same', async () => {
    for (let i = 0; i < EARLY_ACCESS_LIMITS.perAddress; i += 1) await send({ email: 'not an email' }).expect(400);
    await send({ email: 'real@example.com' }).expect(429);
  });

  it('starts an address again once its hour has passed', async () => {
    for (let i = 0; i < EARLY_ACCESS_LIMITS.perAddress; i += 1) await send({ email: `p${i}@example.com` }).expect(200);
    await send({ email: 'late@example.com' }).expect(429);
    await handle.db.execute(sql`update ${earlyAccessLimits} set window_started_at = now() - interval '61 minutes'`);
    await send({ email: 'late@example.com' }).expect(200);
  });

  it('refuses everyone once the whole list has taken its hour’s share, in its own words', async () => {
    await handle.db.insert(earlyAccessLimits).values({ key: 'all', windowStartedAt: new Date(), attempts: EARLY_ACCESS_LIMITS.all });
    const refused = await send({ email: 'maya@example.com' });
    expect(refused.status).toBe(429);
    expect(refused.body.message).toBe('Builtiz is getting too many email addresses right now. Yours was not saved. Try again in 1 hour.');
    expect(await rows()).toHaveLength(0);
  });

  it('counts only well-formed addresses toward everyone\'s limit, so junk cannot close the list for all', async () => {
    await handle.db.insert(earlyAccessLimits).values({ key: 'all', windowStartedAt: new Date(), attempts: EARLY_ACCESS_LIMITS.all - 1 });
    for (let i = 0; i < 5; i += 1) await send({ email: 'not an email' }, `198.51.100.${i + 1}`).expect(400);
    await send({ email: 'still-room@example.com' }, '198.51.100.99').expect(200);
    await send({ email: 'now-full@example.com' }, '198.51.100.98').expect(429);
  });

  it('starts everyone\'s count again once its hour has passed', async () => {
    await handle.db.insert(earlyAccessLimits).values({ key: 'all', windowStartedAt: new Date(Date.now() - 61 * 60_000), attempts: EARLY_ACCESS_LIMITS.all + 5 });
    await send({ email: 'maya@example.com' }).expect(200);
  });

  it('deletes rows whose hour has long passed on every try, a refused one too', async () => {
    await handle.db.insert(earlyAccessLimits).values({ key: 'address:old', windowStartedAt: new Date(Date.now() - 3 * 60 * 60_000), attempts: 3 });
    for (let i = 0; i < EARLY_ACCESS_LIMITS.perAddress; i += 1) await send({ email: 'x' }, '192.0.2.77').expect(400);
    await handle.db.execute(sql`update ${earlyAccessLimits} set window_started_at = now() - interval '3 hours' where key = 'all'`);
    await handle.db.insert(earlyAccessLimits).values({ key: 'address:old', windowStartedAt: new Date(Date.now() - 3 * 60 * 60_000), attempts: 3 });
    await send({ email: 'x' }, '192.0.2.77').expect(429);
    const keys = (await handle.db.select().from(earlyAccessLimits)).map((row) => row.key);
    expect(keys).not.toContain('address:old');
  });

  it('counts an IPv6 caller by its /64, so made-up addresses in one network share one limit', async () => {
    expect(limitedAddress('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64');
    expect(limitedAddress('2001:0db8:0001:0002:ffff:0:0:9')).toBe('2001:db8:1:2::/64');
    expect(limitedAddress('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(limitedAddress('::1')).toBe('0:0:0:0::/64');
    expect(limitedAddress('203.0.113.7')).toBe('203.0.113.7');
    expect(limitedAddress('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(limitedAddress('0:0:0:0:0:FFFF:198.51.100.4')).toBe('198.51.100.4');
    for (let i = 0; i < EARLY_ACCESS_LIMITS.perAddress; i += 1) await send({ email: `v6-${i}@example.com` }, `2001:db8:1:2::${i + 1}`).expect(200);
    await send({ email: 'v6-more@example.com' }, '2001:db8:1:2:ffff::9').expect(429);
    await send({ email: 'v6-other@example.com' }, '2001:db8:1:3::1').expect(200);
  });

  it('keeps no caller address in the table, only a keyed hash of it', async () => {
    await send({ email: 'maya@example.com' }, '203.0.113.99').expect(200);
    const keys = (await handle.db.select().from(earlyAccessLimits)).map((row) => row.key);
    expect(keys).toContain('all');
    expect(keys.join(' ')).not.toContain('203.0.113.99');
  });

  it('counts tries sent at once exactly, with no lost update', async () => {
    const total = EARLY_ACCESS_LIMITS.perAddress + 4;
    const answers = await Promise.all(Array.from({ length: total }, (_, i) => send({ email: `burst${i}@example.com` }, '192.0.2.50')));
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(EARLY_ACCESS_LIMITS.perAddress);
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(4);
  });
});
