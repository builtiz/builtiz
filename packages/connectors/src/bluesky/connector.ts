import {
  ConnectRefused,
  HttpFailure,
  SignInEnded,
  type BaseContext,
  type CallContext,
  type Connector,
  type Content,
  type Found,
  type HttpAnswer,
  type NetworkAccount,
  type Outcome,
  type Prepared,
  type Secrets,
} from '../contract.js';
import { buildLinkPreview } from '../link-preview.js';
import { RULES, overLimit } from '../rules.js';
import { BLUESKY_DEFAULTS, isHandle, readHandle, resolveHandle, resolveServer, type BlueskyConfig } from './identity.js';
import { findMarks } from './text.js';
import { newTid, tidFloor } from './tid.js';

/** Read 22 Nov 2026 from Bluesky's documentation and its published server code. */
const COLLECTION = 'app.bsky.feed.post';
/** New AT Protocol records use base32 CIDv1 with the DAG-CBOR codec and a SHA-256 digest. */
const RECORD_CID = /^bafyrei[a-h][a-z2-7]{50}[aeimquy4]$/;
/** One create call never waits longer than this. */
const CREATE_TIMEOUT_MS = 20_000;
const CALL_TIMEOUT_MS = 10_000;
/** One image of up to 2,000,000 bytes, on a slow line. */
const UPLOAD_TIMEOUT_MS = 60_000;
/** A preview image may be this large (Bluesky's limit for the image of a link preview). */
const PREVIEW_IMAGE_BYTES = 1_000_000;
/** The most mentions looked up for one post. */
const MENTIONS_MAX = 10;
/** A read by words asks for this many records a call (Bluesky's most) and makes at most this many calls. */
const LIST_PAGE = 100;
const LIST_PAGES_MAX = 5;
/** How far the clock that made a post's key may have run behind the clock that set its time. */
const KEY_CLOCK_SLACK_MS = 5 * 60_000;
/**
 * How far a record's own time (the worker's clock at the send) may fall before the post's time (the database's clock).
 * Short on purpose: wider, the same words the person posted by hand a few minutes earlier would be taken for this post.
 */
const MADE_CLOCK_SLACK_MS = 10_000;
/** An app password as Bluesky makes them: four groups of four. A main password never has this shape. */
const APP_PASSWORD = /^[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}-[a-z2-7]{4}$/;

type ErrorBody = { error?: string; message?: string };

function body(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The network's own words for an answer, for the log and support: its status and error name. Never a pass or a password. */
function detail(answer: HttpAnswer): string {
  const { error, message } = body(answer) as ErrorBody;
  // One line, whatever the network sent: its text goes to a log and must not be able to start a line of its own.
  const plain = (value: unknown, max: number) => String(value).replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, max);
  return `answered ${answer.status}${error ? ` ${plain(error, 60)}` : ''}${message ? `: ${plain(message, 200)}` : ''}`;
}

const errorName = (answer: HttpAnswer) => String((body(answer) as ErrorBody).error ?? '');
const bearer = (pass: string | undefined) => ({ authorization: `Bearer ${pass ?? ''}` });

/** When the network asked us to come back: from its headers, at least 1 minute and at most a day away. */
function retryAt(answer: HttpAnswer, now: Date): Date {
  const reset = Number(answer.headers['ratelimit-reset']);
  const after = Number(answer.headers['retry-after']);
  let at = Number.isFinite(reset) && reset > 0 ? reset * 1000 : Number.isFinite(after) && after > 0 ? now.getTime() + after * 1000 : 0;
  at = Math.max(at, now.getTime() + 60_000);
  return new Date(Math.min(at, now.getTime() + 86_400_000));
}

/** When a pass ends, read from the pass itself. Undefined when it cannot be read: then the network's refusal says so. */
function endsAt(pass: string | undefined): number | undefined {
  try {
    const payload: unknown = JSON.parse(Buffer.from((pass ?? '').split('.')[1] ?? '', 'base64url').toString('utf8'));
    const exp = (payload as { exp?: unknown }).exp;
    return typeof exp === 'number' ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A picture address that is safe to store and show: https, an ordinary length, no space, quote, angle bracket
 * or control character, and one that reads as an address. The address comes from the person's own server, so
 * it can name any host.
 */
export function pictureAddress(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 1000 || !/^https:\/\/[^\s"'<>\u0000-\u001f\u007f]+$/.test(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

export function blueskyConnector(config: BlueskyConfig = BLUESKY_DEFAULTS): Connector {
  const xrpc = (account: Pick<NetworkAccount, 'serverUrl'>, method: string) => `${account.serverUrl}/xrpc/${method}`;

  return {
    network: 'bluesky',
    rules: RULES.bluesky,
    newPostKey: () => newTid(),

    async connect(input, ctx) {
      const handle = readHandle(input.handle);
      const password = input.password.trim().toLowerCase();
      if (!APP_PASSWORD.test(password)) throw new ConnectRefused('main_password', 'not the shape of an app password');
      let did: string | undefined;
      let serverUrl: string | undefined;
      try {
        did = await resolveHandle(handle, ctx, config);
        if (!did) throw new ConnectRefused('handle_not_found', 'the handle leads to no account');
        serverUrl = await resolveServer(did, handle, ctx, config);
        if (!serverUrl) throw new ConnectRefused('handle_not_found', 'the account names no server, or not this handle');
      } catch (error) {
        if (error instanceof HttpFailure) throw new ConnectRefused('network_unreachable', error.message);
        throw error;
      }
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: `${serverUrl}/xrpc/com.atproto.server.createSession`,
          json: { identifier: did, password },
          timeoutMs: CALL_TIMEOUT_MS,
          maxBytes: 100_000,
        });
      } catch (error) {
        if (error instanceof HttpFailure) throw new ConnectRefused('network_unreachable', error.message);
        throw error;
      }
      if (answer.status !== 200) {
        const name = errorName(answer);
        if (answer.status === 429) throw new ConnectRefused('limited', detail(answer));
        if (name === 'AuthFactorTokenRequired') throw new ConnectRefused('main_password', detail(answer));
        if (name.startsWith('Account')) throw new ConnectRefused('account_cannot_post', detail(answer));
        if (answer.status >= 500) throw new ConnectRefused('network_unreachable', detail(answer));
        throw new ConnectRefused('app_password_refused', detail(answer));
      }
      const session = body(answer);
      if (session.did !== did || typeof session.accessJwt !== 'string' || typeof session.refreshJwt !== 'string') {
        throw new ConnectRefused('network_unreachable', 'the sign-in answer was not for this account');
      }
      if (session.active === false) throw new ConnectRefused('account_cannot_post', `the account is ${String(session.status ?? 'not active')}`);
      // The handle the server answers is taken only when it is a handle; otherwise the one the person typed and the account's record named back.
      const account: NetworkAccount = { networkAccountId: did, handle: isHandle(session.handle) ? session.handle : handle, name: '', serverUrl };
      // The name the person shows on Bluesky. Nice to have: a failure here never stops a connect.
      try {
        const url = new URL(xrpc(account, 'app.bsky.actor.getProfile'));
        url.searchParams.set('actor', did);
        const profile = await ctx.http.request({ method: 'GET', url: url.toString(), headers: bearer(session.accessJwt), timeoutMs: 5_000, maxBytes: 100_000 });
        const name = body(profile).displayName;
        if (profile.status === 200 && typeof name === 'string') account.name = Array.from(name.trim()).slice(0, 100).join('');
        // The person's picture: only an https address of ordinary length is kept.
        const avatar = body(profile).avatar;
        const picture = pictureAddress(avatar);
        if (profile.status === 200 && picture) account.avatarUrl = picture;
      } catch {
        // No name.
      }
      return { account, secrets: { accessJwt: session.accessJwt, refreshJwt: session.refreshJwt }, signInEndsAt: null };
    },

    needsRefresh(secrets, now) {
      const end = endsAt(secrets.accessJwt);
      return end !== undefined && end - now.getTime() < 5 * 60_000;
    },

    async refresh(account, secrets, ctx) {
      const answer = await ctx.http.request({
        method: 'POST',
        url: xrpc(account, 'com.atproto.server.refreshSession'),
        headers: bearer(secrets.refreshJwt),
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      if (answer.status !== 200) {
        const name = errorName(answer);
        if (name.startsWith('Account')) throw new SignInEnded('account_cannot_post', detail(answer));
        // Any other refusal that is not "wait" or a failure on Bluesky's side will not get better by trying again
        // (the account is gone, the pass is not one Bluesky knows): the person connects again.
        if (answer.status >= 400 && answer.status < 500 && answer.status !== 429) throw new SignInEnded('needs_reconnecting', detail(answer));
        throw new Error(`refresh ${detail(answer)}`);
      }
      const session = body(answer);
      if (typeof session.accessJwt !== 'string' || typeof session.refreshJwt !== 'string') throw new Error('refresh answered no pass');
      if (session.active === false) throw new SignInEnded('account_cannot_post', `the account is ${String(session.status ?? 'not active')}`);
      return { accessJwt: session.accessJwt, refreshJwt: session.refreshJwt };
    },

    async readPicture(ctx) {
      const url = new URL(xrpc(ctx.account, 'app.bsky.actor.getProfile'));
      url.searchParams.set('actor', ctx.account.networkAccountId);
      const profile = await ctx.http.request({ method: 'GET', url: url.toString(), headers: bearer(ctx.secrets.accessJwt), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 100_000 });
      if (profile.status !== 200) throw new Error(`profile ${detail(profile)}`);
      const person = body(profile);
      if (Object.hasOwn(person, 'error') || person.did !== ctx.account.networkAccountId || !isHandle(person.handle)) {
        throw new Error('the profile did not confirm the connected Bluesky account');
      }
      if (person.avatar === null || !Object.hasOwn(person, 'avatar')) return null;
      const picture = pictureAddress(person.avatar);
      if (!picture) throw new Error('the profile gave an invalid picture address');
      return picture;
    },

    async signOut(account, secrets, ctx) {
      try {
        await ctx.http.request({ method: 'POST', url: xrpc(account, 'com.atproto.server.deleteSession'), headers: bearer(secrets.refreshJwt), timeoutMs: 5_000, maxBytes: 10_000 });
      } catch {
        // The pass is deleted on our side whatever Bluesky answers.
      }
    },

    async prepare(ctx, content, signal, _postKey, uploadSignal) {
      if (overLimit('bluesky', content.text) > 0) return { kind: 'rejected', problem: 'too_long', detail: 'over the length Bluesky takes' };
      const marks = findMarks(content.text);
      const facets: unknown[] = [];
      let lookedUp = 0;
      for (const mark of marks) {
        const index = { byteStart: mark.byteStart, byteEnd: mark.byteEnd };
        if (mark.kind === 'link') facets.push({ index, features: [{ $type: 'app.bsky.richtext.facet#link', uri: mark.uri }] });
        if (mark.kind === 'tag') facets.push({ index, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: mark.tag }] });
        if (mark.kind === 'mention' && lookedUp < MENTIONS_MAX && !signal?.aborted) {
          lookedUp += 1;
          // A handle that leads nowhere stays plain text, as Bluesky's own app leaves it.
          const did = await resolveHandle(mark.handle, ctx, config).catch(() => undefined);
          if (did) facets.push({ index, features: [{ $type: 'app.bsky.richtext.facet#mention', did }] });
        }
      }
      const record: Record<string, unknown> = { $type: COLLECTION, text: content.text };
      if (facets.length > 0) record.facets = facets;

      // The post's images. A Bluesky post holds one embed, so a post with images has no link preview (its link stays
      // a link). Each image is uploaded here, before the create; one that does not go up stops the post: it is never
      // sent without an image the person approved.
      const images: unknown[] = [];
      for (const image of content.media ?? []) {
        if (!image.bytes) return { kind: 'not_sent', detail: 'an image came without its bytes' };
        let upload: HttpAnswer;
        try {
          upload = await ctx.http.request({
            method: 'POST',
            url: xrpc(ctx.account, 'com.atproto.repo.uploadBlob'),
            headers: { ...bearer(ctx.secrets.accessJwt), 'content-type': image.contentType },
            bytes: image.bytes,
            timeoutMs: UPLOAD_TIMEOUT_MS,
            maxBytes: 100_000,
            ...(uploadSignal ? { signal: uploadSignal } : {}),
          });
        } catch (error) {
          // No post is made by an upload, so a lost answer is safe to try again.
          return { kind: 'not_sent', detail: `upload: ${error instanceof Error ? error.message : String(error)}` };
        }
        const blob = upload.status === 200 ? body(upload).blob : undefined;
        if (!blob) return classifyUpload(upload, ctx.now());
        images.push({ alt: image.description, image: blob, aspectRatio: { width: image.width, height: image.height } });
      }
      if (images.length > 0) {
        record.embed = { $type: 'app.bsky.embed.images', images };
        return { prepared: { record } };
      }

      // The link preview, for the first link. Bluesky builds none itself. A page that gives nothing means no preview.
      const first = marks.find((mark) => mark.kind === 'link');
      if (first?.kind === 'link') {
        const preview = await buildLinkPreview(ctx.http, first.uri, PREVIEW_IMAGE_BYTES, signal);
        if (preview) {
          const external: Record<string, unknown> = { uri: preview.uri, title: preview.title, description: preview.description };
          if (preview.image) {
            try {
              const upload = await ctx.http.request({
                method: 'POST',
                url: xrpc(ctx.account, 'com.atproto.repo.uploadBlob'),
                headers: { ...bearer(ctx.secrets.accessJwt), 'content-type': preview.image.mimeType },
                bytes: preview.image.bytes,
                timeoutMs: CALL_TIMEOUT_MS,
                maxBytes: 100_000,
                ...(signal ? { signal } : {}),
              });
              const blob = body(upload).blob;
              if (upload.status === 200 && blob) external.thumb = blob;
            } catch {
              // No image: the preview still has its words.
            }
          }
          record.embed = { $type: 'app.bsky.embed.external', external };
        }
      }
      return { prepared: { record } };
    },

    async publish(ctx, prepared, postKey, signal): Promise<Outcome> {
      const record = { ...(prepared.record as Record<string, unknown>), createdAt: ctx.now().toISOString() };
      let answer: HttpAnswer;
      try {
        answer = await ctx.http.request({
          method: 'POST',
          url: xrpc(ctx.account, 'com.atproto.repo.createRecord'),
          headers: bearer(ctx.secrets.accessJwt),
          json: { repo: ctx.account.networkAccountId, collection: COLLECTION, rkey: postKey, record },
          timeoutMs: CREATE_TIMEOUT_MS,
          maxBytes: 100_000,
          ...(signal ? { signal } : {}),
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: message } : { kind: 'unknown', detail: message };
      }
      return classifyCreate(answer, ctx.account, postKey, ctx.now());
    },

    async deletePost(ctx, postKey) {
      const answer = await ctx.http.request({
        method: 'POST',
        url: xrpc(ctx.account, 'com.atproto.repo.deleteRecord'),
        headers: bearer(ctx.secrets.accessJwt),
        json: { repo: ctx.account.networkAccountId, collection: COLLECTION, rkey: postKey },
        timeoutMs: CALL_TIMEOUT_MS,
        maxBytes: 100_000,
      });
      if (answer.status !== 200) throw new Error(`delete ${detail(answer)}`);
    },

    async findPost(ctx, { postKey, text, imageCount = 0 }): Promise<Found | 'absent' | 'cannot_check'> {
      const url = new URL(xrpc(ctx.account, 'com.atproto.repo.getRecord'));
      url.searchParams.set('repo', ctx.account.networkAccountId);
      url.searchParams.set('collection', COLLECTION);
      url.searchParams.set('rkey', postKey);
      // This read needs no sign-in, so it works even when the account needs reconnecting.
      const answer = await ctx.http.request({ method: 'GET', url: url.toString(), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 200_000 });
      if (answer.status === 200) {
        const expected = found(ctx.account, postKey);
        const { uri, value } = body(answer) as { uri?: unknown; value?: { $type?: unknown; text?: unknown; createdAt?: unknown; embed?: { $type?: unknown; images?: unknown } } };
        // getRecord may omit the CID. The exact URI and a recognizable post value still identify the record.
        if (uri !== expected.externalId || value?.$type !== COLLECTION || typeof value.text !== 'string' ||
            typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))) {
          throw new Error('read did not confirm the expected Bluesky record');
        }
        // A record exists at this key. A conflict needs human review, never another create.
        if (value.text !== text) return 'cannot_check';
        if (value.embed?.$type === 'app.bsky.embed.images') {
          const images = value.embed.images;
          if (!Array.isArray(images) || !imageCount || images.length !== imageCount ||
            !images.every((file) => file?.image?.$type === 'blob' && typeof file.image.ref?.$link === 'string' && file.image.ref.$link.trim())) return 'cannot_check';
        } else if (imageCount > 0) return 'cannot_check';
        return expected;
      }
      // Only this exact answer means "no such post". Anything else is a read that failed, and is tried again.
      if (answer.status === 400 && body(answer).error === 'RecordNotFound') return 'absent';
      throw new Error(`read ${detail(answer)}`);
    },

    /**
     * For a post with no key (restored from a backup made before it was sent): the account's own records, newest
     * key first (read 13 Dec 2026 from Bluesky's published server code: ordered by key, descending; the cursor is
     * the last key; 100 a call; no sign-in). Builtiz's keys hold their time, so once the read reaches a key older than
     * the post's time, every post Builtiz could have made for it has been seen. "Absent" is answered only then, or at
     * the end of the account's records; an answer out of that order, or more records than are read, is "cannot say".
     */
    async findPostByWords(ctx, { text, sentAfter, imageCount }): Promise<Found | 'absent' | 'cannot_check'> {
      const floor = tidFloor(sentAfter.getTime() - KEY_CLOCK_SLACK_MS);
      let cursor: string | undefined;
      let last: string | undefined;
      for (let page = 0; page < LIST_PAGES_MAX; page += 1) {
        const url = new URL(xrpc(ctx.account, 'com.atproto.repo.listRecords'));
        url.searchParams.set('repo', ctx.account.networkAccountId);
        url.searchParams.set('collection', COLLECTION);
        url.searchParams.set('limit', String(LIST_PAGE));
        if (cursor) url.searchParams.set('cursor', cursor);
        const answer = await ctx.http.request({ method: 'GET', url: url.toString(), timeoutMs: CALL_TIMEOUT_MS, maxBytes: 2_000_000 });
        // A refused request (the account is gone from this server: deleted, deactivated or moved): asking again
        // would get the same answer every hour, so the person is asked. Any other failure is tried again.
        if (answer.status === 400) return 'cannot_check';
        if (answer.status !== 200) throw new Error(`read ${detail(answer)}`);
        const { records, cursor: next } = body(answer) as { records?: unknown; cursor?: unknown };
        if (!Array.isArray(records)) throw new Error('read answered no list of records');
        for (const one of records as Array<{ uri?: unknown; value?: { text?: unknown; createdAt?: unknown; embed?: { $type?: unknown; images?: unknown } } }>) {
          const rkey = typeof one.uri === 'string' ? one.uri.split('/').pop() ?? '' : '';
          // Not newest key first: the rule this read stands on does not hold for this answer.
          if (!rkey || (last !== undefined && rkey >= last)) return 'cannot_check';
          last = rkey;
          if (rkey < floor) return 'absent';
          const made = typeof one.value?.createdAt === 'string' ? Date.parse(one.value.createdAt) : NaN;
          const embed = one.value?.embed;
          const held = embed?.$type === 'app.bsky.embed.images' && Array.isArray(embed.images) ? embed.images.length : 0;
          if (one.value?.text === text && Number.isFinite(made) && made >= sentAfter.getTime() - MADE_CLOCK_SLACK_MS) {
            // The copy this read stands on may be older than the person's last change to the post's images, so
            // another count is not proof the post is not ours: the person is asked, never told it is missing.
            if (held !== (imageCount ?? 0)) return 'cannot_check';
            return found(ctx.account, rkey);
          }
        }
        // The end of the account's records.
        if (records.length === 0 || typeof next !== 'string' || !next) return 'absent';
        cursor = next;
      }
      return 'cannot_check';
    },
  };
}

function found(account: NetworkAccount, postKey: string): Found {
  return {
    externalId: `at://${account.networkAccountId}/${COLLECTION}/${postKey}`,
    // The permanent id, not the handle, so the link still works after the person changes their handle.
    url: `https://bsky.app/profile/${account.networkAccountId}/post/${postKey}`,
  };
}

/**
 * What each answer to a create means for the post. Bluesky answers a refused
 * sign-in and a limit before it writes anything; a 500 is also what a used key
 * answers, so every 5xx goes to the check and is never sent again unchecked.
 */
export function classifyCreate(answer: HttpAnswer, account: NetworkAccount, postKey: string, now: Date): Outcome {
  const name = errorName(answer);
  const text = detail(answer);
  if (answer.status >= 200 && answer.status < 300) {
    const expected = found(account, postKey);
    const { uri, cid } = body(answer);
    if (uri === expected.externalId && typeof cid === 'string' && cid.length === 59 && RECORD_CID.test(cid)) {
      return { kind: 'posted', ...expected };
    }
    // An incomplete or contradictory reply can still follow a write. Read the original key before doing anything else.
    return { kind: 'unknown', detail: `answered ${answer.status} without confirming the expected Bluesky record` };
  }
  if (answer.status === 429) return { kind: 'limited', retryAt: retryAt(answer, now), detail: text };
  // 408, 409 and 425 can come from something between us and Bluesky after the request was passed on: check first.
  if (answer.status >= 500 || answer.status === 408 || answer.status === 409 || answer.status === 425) return { kind: 'unknown', detail: text };
  if (name === 'ExpiredToken' || name === 'InvalidToken') return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: text };
  if (name.startsWith('Account')) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
  if (answer.status === 401 || name === 'AuthMissing' || name === 'AuthenticationRequired') {
    return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  }
  // An upload this post names is no longer there (read 13 Dec 2026 from Bluesky's published server code: "Could not
  // find blob", `BlobNotFound`; an upload no post uses is deleted after some minutes). Nothing was written, and the
  // next try uploads again.
  if (name === 'BlobNotFound') return { kind: 'not_sent', detail: text, staleMedia: true };
  return { kind: 'rejected', problem: 'refused', detail: text };
}

/**
 * What an answer to an upload that gave no file means for the post. An upload makes no post, so nothing here is
 * ever "maybe sent": a limit waits, a refused sign-in is the account's, a plain refusal of the file fails the post,
 * and anything else (a server error, an answer without a file) is tried again.
 */
export function classifyUpload(answer: HttpAnswer, now: Date): Exclude<Outcome, { kind: 'posted' }> {
  const name = errorName(answer);
  const text = `upload: ${detail(answer)}`;
  if (answer.status === 429) return { kind: 'limited', retryAt: retryAt(answer, now), detail: text };
  if (name === 'ExpiredToken' || name === 'InvalidToken') return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail: text };
  if (name.startsWith('Account')) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail: text };
  if (answer.status === 401 || name === 'AuthMissing' || name === 'AuthenticationRequired') return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail: text };
  if (answer.status >= 400 && answer.status < 500 && answer.status !== 408 && answer.status !== 409 && answer.status !== 425) return { kind: 'rejected', problem: 'refused', detail: text };
  return { kind: 'not_sent', detail: text };
}
