import { createReadStream, statSync } from 'node:fs';
import { connectors, YOUTUBE_DEFAULTS, type CallContext, type Content, type Outcome } from '@builtiz/connectors';
import { createDb, socialAccounts } from '@builtiz/db';
import { and, eq } from 'drizzle-orm';
import { guardedHttp, resolveTxt } from './networks/guarded-http.js';
import { onThisMachine } from './networks/networks.js';
import { readTokenKeys } from './networks/secrets.js';
import { asNetworkAccount, freshSecrets, type Networks } from './networks/social-accounts.js';

/**
 * The YouTube live check: runs the YouTube connector against a real channel, the way the worker uses it, and says what
 * real YouTube answers. Google signs people in only on its own page, so the check uses a YouTube channel already
 * connected in Builtiz (Social accounts, Connect YouTube) and its stored sign-in. The sign-in is never printed, and
 * neither is an upload's address (whoever holds it can send bytes into the upload).
 *
 *   DATABASE_URL=… TOKEN_KEYS=… YOUTUBE_CLIENT_ID=… YOUTUBE_CLIENT_SECRET=… pnpm --filter @builtiz/api run youtube-live-check -- --post VIDEO_FILE=/path/to/video.mp4
 *
 * Without --post it reads only: the account, the permissions Google granted, the channel and its newest uploads.
 * With --post it uploads ONE video from VIDEO_FILE, as Private (only the channel sees it), and stops the first send
 * partway on purpose: the check must then find the same upload waiting for the rest, and finish it with no second
 * upload. That is the resume every cut connection relies on. Use a file of 20 MB or more so the stop lands partway.
 * The video stays Private on the channel; the check prints its address to delete it by hand.
 * --cut-at-end (with --post) stops the first send right after the file's last byte was handed to the connection
 * instead (CUT_AFTER_END_MS later, 0 unless set), so YouTube may hold every byte while Builtiz has no answer. It then
 * asks the upload every 2 seconds for a minute and prints each answer: whether YouTube ever says "every byte is in"
 * with no video yet, and for how long.
 * SOCIAL_ACCOUNT_ID picks the channel when more than one is connected. With YOUTUBE_DEV_URL it runs against the stand-in.
 */
const args = process.argv.slice(2);
const posting = args.includes('--post');
const cutAtEnd = args.includes('--cut-at-end');
const { DATABASE_URL: databaseUrl, TOKEN_KEYS: tokenKeys, YOUTUBE_DEV_URL: devUrl, SOCIAL_ACCOUNT_ID: chosen, VIDEO_FILE: videoFile, YOUTUBE_CLIENT_ID: clientId = '', YOUTUBE_CLIENT_SECRET: clientSecret = '' } = process.env;
if (!databaseUrl || !tokenKeys) {
  console.log('Set DATABASE_URL and TOKEN_KEYS: the same values as the API. Nothing was posted.');
  process.exit(2);
}
if (devUrl && (process.env.NODE_ENV === 'production' || !onThisMachine(devUrl))) {
  console.log('YOUTUBE_DEV_URL is for the local stand-in only, an address on this machine. Remove it here. Nothing was posted.');
  process.exit(2);
}
if (posting && !videoFile) {
  console.log('Set VIDEO_FILE to a video on this machine (MP4, 20 MB or more). Nothing was posted.');
  process.exit(2);
}
const keys = readTokenKeys(tokenKeys);
if (!keys) {
  console.log('TOKEN_KEYS could not be read. Nothing was posted.');
  process.exit(2);
}

let failed = 0;
const step = (name: string, ok: boolean, note = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note ? `  (${note})` : ''}`);
};
const note = (name: string, value: string) => console.log(`INFO  ${name}: ${value}`);
const said = (outcome: Outcome) => (outcome.kind === 'posted' ? outcome.url : `${outcome.kind}: ${outcome.detail}`);

const urls = devUrl ? { authUrl: devUrl, tokenUrl: devUrl, apiUrl: devUrl } : {};
const { db, pool } = createDb(databaseUrl, 1, 'builtiz-live-check');
const base = { http: guardedHttp({ allowLocal: Boolean(devUrl) }), resolveTxt, now: () => new Date() };
const all = connectors({ youtube: { clientId, clientSecret, ...urls } });
const networks: Networks = { keys, offered: ['youtube'], connectors: all, base };
const connector = all.youtube;
const apiUrl = devUrl ?? YOUTUBE_DEFAULTS.apiUrl;
const tokenUrl = devUrl ?? YOUTUBE_DEFAULTS.tokenUrl;

/** One read with the person's token. Answers the status and the body; never prints the address. */
const read = async (url: string, token: string) => {
  const answer = await base.http.request({ method: 'GET', url, headers: { authorization: `Bearer ${token}` }, timeoutMs: 10_000, maxBytes: 1_000_000 });
  let body: Record<string, unknown> = {};
  try {
    body = JSON.parse(answer.body.toString('utf8')) as Record<string, unknown>;
  } catch {
    // Not JSON: the status says enough.
  }
  return { status: answer.status, body };
};

try {
  const rows = await db
    .select()
    .from(socialAccounts)
    .where(and(eq(socialAccounts.network, 'youtube'), eq(socialAccounts.status, 'connected'), ...(chosen ? [eq(socialAccounts.id, chosen)] : [])));
  if (rows.length !== 1) {
    console.log(rows.length === 0 ? 'No connected YouTube channel was found. Connect one in Builtiz first. Nothing was posted.' : `${rows.length} YouTube channels are connected. Set SOCIAL_ACCOUNT_ID to one of: ${rows.map((r) => `${r.id} (${r.handle})`).join(', ')}. Nothing was posted.`);
    process.exit(2);
  }
  const row = rows[0]!;
  console.log(`Channel: ${row.handle} (${row.id}).`);
  const secrets = await freshSecrets(db, networks, row);
  step('read the stored sign-in (renewed first if due)', Boolean(secrets?.accessToken && secrets.refreshToken));
  if (!secrets?.accessToken) throw new Error('no sign-in is stored for this channel');
  const token = secrets.accessToken;

  const info = await read(`${tokenUrl}/tokeninfo?access_token=${encodeURIComponent(token)}`, token);
  note('permissions Google granted', typeof info.body.scope === 'string' ? info.body.scope : `not said (answered ${info.status})`);
  step('both permissions are granted (upload, read)', typeof info.body.scope === 'string' && info.body.scope.includes('youtube.upload') && info.body.scope.includes('youtube.readonly'));

  const channel = await read(`${apiUrl}/youtube/v3/channels?part=id,snippet,status,contentDetails&mine=true`, token);
  const item = (Array.isArray(channel.body.items) ? channel.body.items[0] : undefined) as Record<string, any> | undefined;
  step('YouTube accepts the sign-in, for the same channel', channel.status === 200 && item?.id === row.networkAccountId, `answered ${channel.status}`);
  note('long uploads (over 15 minutes)', String(item?.status?.longUploadsStatus ?? 'not said'));
  const uploads = String(item?.contentDetails?.relatedPlaylists?.uploads ?? '');
  const newest = await read(`${apiUrl}/youtube/v3/playlistItems?part=snippet&maxResults=5&playlistId=${encodeURIComponent(uploads)}`, token);
  note('newest uploads read', newest.status === 200 ? String((newest.body.items as unknown[] | undefined)?.length ?? 0) : `answered ${newest.status}`);

  if (!posting) {
    console.log('\nAdd --post and VIDEO_FILE to upload one Private video, stopped partway and finished. Nothing was posted.');
    process.exit(failed === 0 ? 0 : 1);
  }

  const size = statSync(videoFile!).size;
  const lateCut = new AbortController();
  const started = new Date();
  const text = `Builtiz live check ${started.toISOString()}. This Private test video is deleted soon.`;
  const details = { videoTitle: `Builtiz live check ${started.toISOString().slice(0, 16)}`, visibility: 'private', madeForKids: false, madeWithAi: false };
  const video: NonNullable<Content['video']> = {
    id: 'live-check',
    contentType: 'video/mp4',
    bytes: size,
    width: 1920,
    height: 1080,
    durationMs: 10_000,
    open: async (start: number) => {
      const stream = createReadStream(videoFile!, { start });
      if (cutAtEnd && !lateCut.signal.aborted) stream.once('end', () => setTimeout(() => lateCut.abort(new Error('stopped by the check after the last byte')), Number(process.env.CUT_AFTER_END_MS ?? 0)));
      return stream;
    },
  };
  const ctx: CallContext = { ...base, account: asNetworkAccount(row), secrets };

  const whileSending = () => {
    console.log(`\nStopped while posting. Look at ${row.handle}'s videos in YouTube Studio and delete the Private one starting "Builtiz live check" if it is there.`);
    process.exit(130);
  };
  process.once('SIGINT', whileSending);
  const first = await connector.prepare(ctx, { text, video, networkDetails: details }, undefined, connector.newPostKey());
  if ('kind' in first) throw new Error(`the upload's start was refused: ${said(first)}`);
  const session = first.uploadSession;
  step('open one upload, with its address', typeof session === 'string');
  // The first send stops itself partway, as a cut connection would.
  const cut = await connector.publish(ctx, first.prepared, '', cutAtEnd ? lateCut.signal : AbortSignal.timeout(1_500));
  step(cutAtEnd ? 'the first send stopped after its last byte (or had already finished)' : 'the first send stopped partway (or had already finished)', cut.kind === 'unknown' || cut.kind === 'posted', said(cut));
  if (cutAtEnd && cut.kind !== 'posted') {
    // What the upload itself answers, as the connector asks it: an empty PUT that writes nothing. Never its address.
    const from = Date.now();
    let heldFor = 0;
    for (let i = 0; i < 30; i += 1) {
      const answer = await base.http.request({ method: 'PUT', url: session!, headers: { authorization: `Bearer ${token}`, 'content-range': `bytes */${size}`, 'content-length': '0' }, timeoutMs: 20_000, maxBytes: 200_000 });
      const held = /^bytes=0-(\d+)$/.exec(answer.headers.range ?? '');
      const bytes = held ? Number(held[1]) + 1 : 0;
      const every = answer.status === 308 && bytes >= size;
      if (every) heldFor = Date.now() - from;
      note(`asked after ${((Date.now() - from) / 1000).toFixed(1)} s`, answer.status === 308 ? `308, holds ${bytes} of ${size} bytes${every ? ': EVERY BYTE, NO VIDEO YET' : ''}` : `answered ${answer.status}`);
      if (answer.status !== 308 || !every) break;
      await new Promise((resolve) => setTimeout(resolve, 2_000));
    }
    note('YouTube held every byte with no video', heldFor ? `yes, for at least ${(heldFor / 1000).toFixed(1)} s` : 'not seen in this run');
  }

  const found = await connector.findPost(ctx, { postKey: '', text, sentAfter: started, uploadSession: session!, videoBytes: size, networkDetails: details }).catch((error: unknown) => {
    // An upload that holds every byte with no video: the check says "read again" for 10 minutes.
    if (!cutAtEnd) throw error;
    note('the check said', error instanceof Error ? error.message : 'read again');
    return 'resume' as const;
  });
  // The stop can land after the last byte left (a fast link): the upload is then finished, and asking it says so.
  step('asked, the same upload waits for the rest, or says it finished', found === 'resume' || typeof found === 'object', found === 'resume' ? 'waits for the rest' : typeof found === 'object' ? 'already finished: use a larger file to see a resume' : found);

  const again = await connector.prepare(ctx, { text, video, networkDetails: details, uploadSession: session! }, undefined, '');
  if ('kind' in again) throw new Error(`the resume was refused: ${said(again)}`);
  step('the next try opens no second upload', again.uploadSession === undefined);
  const outcome = await connector.publish(ctx, again.prepared, '');
  process.off('SIGINT', whileSending);
  step('the rest is sent into the same upload, and the video is made', outcome.kind === 'posted', said(outcome));
  if (outcome.kind === 'posted') {
    note('delete it by hand (it is Private)', outcome.url);
    const byWords = await connector.findPost(ctx, { postKey: '', text, sentAfter: started, networkDetails: details });
    step('the check also finds it by its title and words', typeof byWords !== 'string' && byWords.externalId === outcome.externalId, typeof byWords === 'string' ? byWords : 'found');
  }
} catch (error) {
  step('the run stopped early', false, error instanceof Error ? error.message : 'unknown');
} finally {
  await pool.end();
}
console.log(failed === 0 ? '\nEvery step passed.' : `\n${failed} step${failed === 1 ? '' : 's'} failed.`);
process.exitCode = failed === 0 ? 0 : 1;
