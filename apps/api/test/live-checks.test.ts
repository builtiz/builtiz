import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpRequest } from '@builtiz/connectors';
import { startDiscordStandIn, type DiscordStandIn, startInstagramStandIn, startYoutubeStandIn, type InstagramStandIn, type YoutubeStandIn } from '@builtiz/connectors/testing';
import { accounts, type DbHandle } from '@builtiz/db';
import { createQueue, type Queue } from '@builtiz/queue';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { guardedHttp } from '../src/networks/guarded-http.js';
import { createNetworks } from '../src/networks/networks.js';
import { saveConnection } from '../src/networks/social-accounts.js';
import { forgetEveryone, freshDb, testApp, testDatabaseUrl, TEST_TOKEN_KEYS } from './helpers.js';

/**
 * Checks normally run by hand on the real networks (`discord-live-check --images`, `instagram-live-check --cut-publish`,
 * `youtube-live-check --cut-at-end` and `--cancel`), run here against the stand-ins, so the branch each exists for is
 * seen to run before a real post is spent on it: a publish left with no answer that lands later, an upload that holds
 * every byte and makes its video later, and an upload asked to end. Each check is the script itself, run in this
 * process with its own arguments and settings; the stand-ins answer in place of Discord, Meta and YouTube.
 */
describe('the live checks, against the stand-ins', () => {
  let handle: DbHandle;
  let queue: Queue;
  let dir: string;
  const kept = { argv: process.argv, env: { ...process.env } };
  const signals = process.listeners('SIGINT');
  const timers: NodeJS.Timeout[] = [];

  beforeAll(async () => {
    handle = await freshDb();
    await forgetEveryone(handle);
    queue = await createQueue(testDatabaseUrl(), { role: 'api' });
    dir = await mkdtemp(join(tmpdir(), 'builtiz-live-check-'));
  });
  afterAll(async () => {
    await queue.stop();
    await handle.pool.end();
    await rm(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    process.argv = kept.argv;
    for (const name of Object.keys(process.env)) if (!(name in kept.env)) delete process.env[name];
    Object.assign(process.env, kept.env);
    process.exitCode = undefined;
    vi.restoreAllMocks();
    // What a check left behind when it ended early: its Ctrl-C listener, and a stand-in's pending answer.
    for (const listener of process.listeners('SIGINT')) if (!signals.includes(listener)) process.off('SIGINT', listener);
    for (const timer of timers.splice(0)) clearTimeout(timer);
  });

  /** Runs one check as the command line would: its lines, and the code it ended with. `onLine` sees each line as it is printed. */
  async function run(script: string, load: () => Promise<unknown>, args: string[], env: Record<string, string>, onLine?: (line: string) => void): Promise<{ lines: string[]; code: number }> {
    class Exit extends Error {
      constructor(readonly code: number) {
        super(`exit ${code}`);
      }
    }
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((...said: unknown[]) => {
      for (const line of said.join(' ').split('\n')) {
        lines.push(line);
        onLine?.(line);
      }
    });
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Exit(code ?? 0);
    }) as never);
    process.argv = ['node', script, ...args];
    Object.assign(process.env, { DATABASE_URL: testDatabaseUrl(), TOKEN_KEYS: TEST_TOKEN_KEYS, ...env });
    vi.resetModules();
    let code: number;
    try {
      await load();
      code = Number(process.exitCode ?? 0);
    } catch (error) {
      if (!(error instanceof Exit)) throw error;
      code = error.code;
    }
    return { lines, code };
  }
  const resultOf = (lines: string[]) => {
    const results = lines.filter((line) => line.startsWith('RESULT  '));
    expect(results, lines.join('\n')).toHaveLength(1);
    return results[0]!;
  };

  describe('Discord', () => {
    let stand: DiscordStandIn;
    afterEach(async () => {
      vi.doUnmock('../src/networks/guarded-http.js');
      await stand.close();
    });

    type DiscordFault = 'broken read' | 'wrong 404' | 'lost reply' | 'wrong channel' | 'wrong owner' | 'wrong words' | 'wrong id' |
      'limits' | 'wrong limit words' | 'wrong limit owner' | 'missing picture' | 'moved hook' |
      'lost pictures' | 'other 400' | 'transport failure';
    async function check(fault?: DiscordFault) {
      stand = await startDiscordStandIn();
      stand.addChannel('live check');
      const networks = createNetworks({
        TOKEN_KEYS: TEST_TOKEN_KEYS, DISCORD_DEV_URL: stand.url, DISCORD_POSTING_CLIENT_ID: stand.clientId,
        DISCORD_POSTING_CLIENT_SECRET: stand.clientSecret, DISCORD_OFFERED: 'on',
      });
      const connector = networks.connectors.discord;
      const returnTo = 'https://app.builtiz.test/api/social-accounts/discord/return';
      const codeVerifier = 'discord-live-check-0123456789-0123456789-0123456789';
      const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
      const page = await fetch(connector.signInAddress!({ state: 'discord-state-0123456789', returnTo, codeChallenge }), { redirect: 'manual' });
      const code = new URL(page.headers.get('location')!).searchParams.get('code')!;
      const [account] = await handle.db.insert(accounts).values({}).returning();
      const saved = await saveConnection(handle.db, queue, networks, account!.id, 'discord', await connector.finishConnect!({ code, returnTo, codeVerifier }, networks.base));
      if (saved.kind !== 'connected') throw new Error(saved.kind);
      if (fault === 'lost reply') stand.next('lost_reply');
      if (fault === 'lost pictures') stand.next('ok', 'lost_reply');
      if (fault === 'moved hook') stand.moveWebhooks(stand.addChannel('other').channelId);
      // Change only the reply on the wire. The stand-in still gets every actual send, read and delete.
      const reads: number[] = [];
      let deletes = 0;
      const http = guardedHttp({ allowLocal: true });
      vi.doMock('../src/networks/guarded-http.js', () => ({
        guardedHttp: () => ({
          async request(request: HttpRequest) {
            if (fault === 'transport failure' && stand.sends === 2 && request.method === 'POST') throw new Error('sensitive-test-value');
            if (request.method === 'DELETE') deletes += 1;
            const answer = await http.request(request);
            if (fault === 'other 400' && request.method === 'POST' && answer.status === 400) {
              return { ...answer, body: Buffer.from('{"code":50035,"message":"sensitive-test-value"}') };
            }
            if (stand.sends === 3 && request.method === 'POST' && answer.status === 200 &&
              (fault === 'wrong limit words' || fault === 'wrong limit owner')) {
              const message = JSON.parse(answer.body.toString());
              if (fault === 'wrong limit words') message.content = 'Different message';
              else message.webhook_id = '999999999999999999';
              return { ...answer, body: Buffer.from(JSON.stringify(message)) };
            }
            if (request.method !== 'GET' || !request.url.includes('/messages/')) return answer;
            reads.push(answer.status);
            if (fault === 'wrong 404' && answer.status === 404) return { ...answer, body: Buffer.from('{"code":10015}') };
            if (stand.sends === 2 && answer.status === 200) {
              if (fault === 'broken read') throw new Error('Read timed out');
              if (fault === 'missing picture') {
                const message = JSON.parse(answer.body.toString());
                message.attachments.pop();
                return { ...answer, body: Buffer.from(JSON.stringify(message)) };
              }
              const message = JSON.parse(answer.body.toString());
              if (fault === 'wrong channel') message.channel_id = '999999999999999999';
              else if (fault === 'wrong owner') message.webhook_id = '999999999999999999';
              else if (fault === 'wrong words') message.content = 'Different message';
              else if (fault === 'wrong id') message.id = '999999999999999999';
              else return answer;
              return { ...answer, body: Buffer.from(JSON.stringify(message)) };
            }
            return answer;
          },
        }),
        resolveTxt: async () => [],
      }));
      const result = await run('discord-live-check', () => import('../src/discord-live-check.js'), ['--images', ...(fault ? ['--limits'] : [])], {
        DISCORD_DEV_URL: stand.url, SOCIAL_ACCOUNT_ID: saved.row.id,
      });
      return { ...result, reads, deletes };
    }

    it('reads back text and three pictures in order and verifies both messages are gone', async () => {
      const { lines, reads, code } = await check();
      expect(code, lines.join('\n')).toBe(0);
      expect(stand.sends).toBe(2);
      expect(stand.messages).toHaveLength(0);
      expect(reads).toEqual([200, 404, 200, 404]);
    });

    it('checks the length limits only after both test messages are gone', async () => {
      const { lines, code, reads } = await check('limits');
      expect(code, lines.join('\n')).toBe(0);
      expect(reads).toEqual([200, 404, 200, 404, 404]);
      expect(stand.messages).toHaveLength(0);
    });

    it.each([
      ['moved hook', 0, 0, 0],
      ['lost reply', 1, 0, 1],
      ['wrong 404', 1, 1, 0],
      ['other 400', 4, 3, 0],
      ['transport failure', 2, 2, 0],
      ['lost pictures', 2, 1, 1],
      ['broken read', 2, 1, 1],
      ['wrong channel', 2, 1, 1],
      ['wrong owner', 2, 1, 1],
      ['wrong words', 2, 1, 1],
      ['wrong id', 2, 1, 1],
      ['wrong limit words', 3, 2, 1],
      ['wrong limit owner', 3, 2, 1],
      ['missing picture', 2, 2, 0],
    ] as const)('stops after %s and deletes only verified messages', async (fault, sends, expectedDeletes, left) => {
      const { code, lines, deletes } = await check(fault);
      expect(code, lines.join('\n')).toBe(1);
      expect(lines.join('\n')).not.toContain('sensitive-test-value');
      expect(stand.sends).toBe(sends);
      expect(deletes).toBe(expectedDeletes);
      expect(stand.messages).toHaveLength(left);
    });
  });

  describe('Instagram', () => {
    let stand: InstagramStandIn;
    const closing: Array<() => Promise<void>> = [];
    afterEach(async () => {
      await stand.close();
      for (const close of closing.splice(0)) await close();
    });

    /** A connected account, the image Meta fetches for the container, and the settings the check reads. */
    async function ready() {
      stand = await startInstagramStandIn();
      stand.addAccount('17841400000000001', 'maya.builds', 'Maya Chen');
      // The image Meta fetches for the container: a JPEG at an address on this machine.
      const jpeg = await sharp({ create: { width: 1080, height: 1080, channels: 3, background: '#2e86ab' } }).jpeg().toBuffer();
      const images = createServer((_request, response) => void response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length }).end(jpeg));
      await new Promise<void>((resolve) => images.listen(0, '127.0.0.1', resolve));
      closing.push(() => new Promise((resolve) => images.close(() => resolve())));
      const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, INSTAGRAM_DEV_URL: stand.url, INSTAGRAM_APP_ID: stand.appId, INSTAGRAM_APP_SECRET: stand.appSecret, INSTAGRAM_CONFIG_ID: stand.configId, INSTAGRAM_OFFERED: 'on' });
      const connector = networks.connectors.instagram;
      const returnTo = 'https://app.builtiz.test/api/social-accounts/instagram/return';
      const page = await fetch(connector.signInAddress!({ state: 'instagram-state-0123456789', returnTo, codeChallenge: 'c' }), { redirect: 'manual' });
      const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
      const [account] = await handle.db.insert(accounts).values({}).returning();
      const saved = await saveConnection(handle.db, queue, networks, account!.id, 'instagram', await connector.finishConnect!({ code: new URL(page.headers.get('location')!).searchParams.get('code')!, returnTo, codeVerifier: 'v' }, base));
      if (saved.kind !== 'connected') throw new Error(saved.kind);

      return {
        handle: saved.row.handle,
        env: {
          INSTAGRAM_DEV_URL: stand.url,
          INSTAGRAM_APP_ID: stand.appId,
          INSTAGRAM_APP_SECRET: stand.appSecret,
          INSTAGRAM_CONFIG_ID: stand.configId,
          SOCIAL_ACCOUNT_ID: saved.row.id,
          INSTAGRAM_IMAGE_URL: `http://127.0.0.1:${(images.address() as AddressInfo).port}/check.jpg`,
          CUT_MS: '100',
          READ_EVERY_MS: '150',
        },
      };
    }

    it('--cut-publish: the publish is left with no answer, Meta publishes it afterwards, and the check sees it land, having published once', async () => {
      const { handle: name, env } = await ready();
      // Meta takes 600 ms to publish; the check stops listening after 100.
      stand.publishHoldMs = 600;
      const { lines, code } = await run('instagram-live-check', () => import('../src/instagram-live-check.js'), ['--post', '--cut-publish'], env);
      const said = lines.join('\n');
      expect(code, said).toBe(0);
      // The branch the check exists for: no answer came, and the outcome was "unknown", not "posted".
      expect(said).toMatch(/PASS {2}the publish was left with no answer, or had already answered {2}\(unknown: /);
      expect(resultOf(lines)).toMatch(/^RESULT {2}Instagram, \d{4}-\d\d-\d\d, against the stand-in: the publish was left after 100 ms with no answer; Meta said FINISHED at the first read and PUBLISHED \d+\.\d s after the publish left\.$/);
      // One publish call, one post; and the line to keep names no account.
      expect([stand.creates, stand.posts.length]).toEqual([1, 1]);
      expect(resultOf(lines)).not.toContain(name);
    });

    it('--cut-publish, where Meta refuses the publish before the cut: the check fails, times nothing, and its line says nothing was measured', async () => {
      // A cut far later than the refusal, so a slow machine cannot turn the refusal into a publish left unanswered.
      const env = { ...(await ready()).env, CUT_MS: '5000' };
      stand.next('refused');
      const started = Date.now();
      const { lines, code } = await run('instagram-live-check', () => import('../src/instagram-live-check.js'), ['--post', '--cut-publish'], env);
      const said = lines.join('\n');
      expect(code, said).toBe(1);
      expect(said).toContain('FAIL  the publish was left with no answer, or had already answered');
      // No ten minutes of reading a container nobody published, and no "Meta never said PUBLISHED" to paste as a measurement.
      expect(said).not.toContain('after the publish left');
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(resultOf(lines)).toMatch(/^RESULT {2}Instagram, \d{4}-\d\d-\d\d, against the stand-in: nothing was measured: the publish was not left unanswered, it ended as \w+ \(not sent, or refused\)\.$/);
      expect(stand.posts).toHaveLength(0);
    });
  });

  describe('YouTube', () => {
    let yt: YoutubeStandIn;
    afterEach(() => yt.close());

    /** A connected channel, a video file, and the settings the check reads. */
    async function ready() {
      yt = await startYoutubeStandIn();
      yt.signInAs(yt.addChannel('Builder ships').id);
      const networks = createNetworks({ TOKEN_KEYS: TEST_TOKEN_KEYS, YOUTUBE_DEV_URL: yt.url, YOUTUBE_CLIENT_ID: yt.clientId, YOUTUBE_CLIENT_SECRET: yt.clientSecret, YOUTUBE_OFFERED: 'on' });
      const api = await testApp(handle, queue, { networks });
      const me = await api.person();
      const started = await me.agent.post('/api/social-accounts/youtube/start').send({}).expect(200);
      const page = await fetch(started.body.address, { redirect: 'manual' });
      const back = new URL(page.headers.get('location')!);
      const landed = await me.agent.get(`${back.pathname}${back.search}`).expect(303);
      const channel = new URL(landed.headers.location!, 'https://app.builtiz.test').searchParams.get('connected')!;
      await api.close();
      const file = join(dir, `video-${Math.random()}.mp4`);
      await writeFile(file, randomBytes(300_000));
      return { YOUTUBE_DEV_URL: yt.url, YOUTUBE_CLIENT_ID: yt.clientId, YOUTUBE_CLIENT_SECRET: yt.clientSecret, SOCIAL_ACCOUNT_ID: channel, VIDEO_FILE: file, ASK_EVERY_MS: '20' };
    }

    it('--cut-at-end: YouTube holds every byte with no video, the check sends nothing more, and it ends once the one video is made', async () => {
      const env = await ready();
      yt.nextBytes('held');
      // YouTube finishes the upload by itself, a moment after the check has watched it held.
      const { lines, code } = await run('youtube-live-check', () => import('../src/youtube-live-check.js'), ['--post', '--cut-at-end'], env, (line) => {
        if (line.includes('YouTube held every byte with no video: yes')) timers.push(setTimeout(() => yt.finishHeld(), 150));
      });
      const said = lines.join('\n');
      expect(code, said).toBe(0);
      expect(said).toContain('EVERY BYTE, NO VIDEO YET');
      expect(said).toContain('PASS  the held upload made its video, with nothing sent again');
      expect(resultOf(lines)).toMatch(/^RESULT {2}YouTube, \d{4}-\d\d-\d\d, against the stand-in: upload cut after its last byte: YouTube held every byte with no video for at least \d+\.\d s; the video was made within \d+\.\d s of the cut, with nothing sent again\.$/);
      expect([yt.starts, yt.bytePuts, yt.videos.length]).toEqual([1, 1, 1]);
      // The address to delete is printed, and kept out of the line to keep.
      expect(said).toContain(`delete it by hand (it is Private): https://www.youtube.com/watch?v=${yt.videos[0]!.id}`);
      expect(resultOf(lines)).not.toContain(yt.videos[0]!.id);
    });

    it('--cut-at-end --cancel: the held upload is asked to end, says it is gone, and never makes a video', async () => {
      const env = await ready();
      yt.nextBytes('held');
      const { lines, code } = await run('youtube-live-check', () => import('../src/youtube-live-check.js'), ['--post', '--cut-at-end', '--cancel'], env);
      const said = lines.join('\n');
      expect(code, said).toBe(0);
      expect(resultOf(lines)).toMatch(/: upload cut after its last byte, held with every byte and no video, then asked to end \(DELETE\): answered 499; asked again, the upload answered 404, so it ended\.$/);
      yt.finishHeld();
      expect([yt.deletes, yt.videos.length]).toEqual([1, 0]);
    });

    it('--cancel, where YouTube will not end an upload: the check says the upload is still open, and where to look', async () => {
      const env = await ready();
      yt.nextBytes('held');
      yt.cancels = 'ignored';
      const { lines, code } = await run('youtube-live-check', () => import('../src/youtube-live-check.js'), ['--post', '--cut-at-end', '--cancel'], env);
      const said = lines.join('\n');
      expect(code, said).toBe(0);
      expect(resultOf(lines)).toMatch(/then asked to end \(DELETE\): answered 405; asked again, the upload answered 308, still holding every byte\.$/);
      expect(said).toContain('The upload did not end. Look at');
    });
  });
});
