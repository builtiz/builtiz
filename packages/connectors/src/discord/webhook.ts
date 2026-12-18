import { HttpFailure, type Http, type HttpAnswer, type Outcome } from '../contract.js';
import { imageFilename, multipart } from '../multipart.js';

/**
 * Posting through a Discord webhook, whichever way the person connected it. Read 8 Dec 2026 from Discord's developer
 * documentation (discord/discord-api-docs at 73332395): `resources/webhook.mdx` (Execute Webhook, Get Webhook with
 * Token, Delete Webhook Message), `topics/rate-limits.mdx`, `topics/opcodes-and-status-codes.mdx`.
 *
 * - Every send asks `wait=true`: without it Discord answers 204 at once, and "a message that is not saved does not
 *   return an error". With it, the answer is the message itself, with its id.
 * - Execute Webhook takes no key of ours (no nonce, no idempotency header), and a webhook token cannot list the
 *   channel's messages: an answer that is lost after the send cannot be checked.
 * - A webhook that answers 404 is gone, and Discord asks that it is never called again ("repeated attempts ... will
 *   result in a temporary restriction"), so it ends the sign-in at once.
 */

/** A snowflake: Discord's ids are 64-bit numbers written in decimal. */
export const SNOWFLAKE = /^[0-9]{15,21}$/;
/** A webhook's token, as Discord makes them (68 characters today). Anything that could break the address is refused. */
export const WEBHOOK_TOKEN = /^[A-Za-z0-9_-]{20,200}$/;

const SEND_TIMEOUT_MS = 20_000;
/**
 * A send that carries images gets a second more for every 2,000,000 bytes (2 MB/s at the least), on top of the 20
 * seconds: ten images of the 5,000,000-byte cap get 45 seconds. With the images' own 150 seconds before the arm that
 * ends inside the job's 5 minutes. Past it the send may have reached Discord, and the person is asked, as for any
 * lost reply.
 */
const SEND_MS_PER_BYTE = 1 / 2000;

/** One image of a send: its bytes, as the engine fitted them, its type and its description. */
export interface WebhookImage {
  bytes: Uint8Array;
  contentType: string;
  description: string;
}
/** When Discord limits a send and names no time: a minute. */
const DEFAULT_WAIT_MS = 60_000;
/** When something in front of Discord refuses a send (no Discord code in the answer): an hour. */
const EDGE_WAIT_MS = 3_600_000;

/** What Builtiz keeps for one connected channel, in `Secrets`. */
export interface WebhookSecrets {
  webhookId: string;
  webhookToken: string;
  guildId: string;
  channelId: string;
}

export function readWebhookSecrets(secrets: Record<string, string>): WebhookSecrets | null {
  const { webhookId, webhookToken, guildId, channelId } = secrets;
  if (!webhookId || !SNOWFLAKE.test(webhookId) || !webhookToken || !WEBHOOK_TOKEN.test(webhookToken)) return null;
  if (!guildId || !SNOWFLAKE.test(guildId) || !channelId || !SNOWFLAKE.test(channelId)) return null;
  return { webhookId, webhookToken, guildId, channelId };
}

/** The address of a message in Discord's app. */
export function messageAddress(guildId: string, channelId: string, messageId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

/** The address of the channel itself, where a person looks for a post Builtiz cannot settle. */
export function channelAddress(guildId: string, channelId: string): string {
  return `https://discord.com/channels/${guildId}/${channelId}`;
}

export function webhookAddress(apiUrl: string, hook: Pick<WebhookSecrets, 'webhookId' | 'webhookToken'>): string {
  return `${apiUrl}/api/v10/webhooks/${hook.webhookId}/${hook.webhookToken}`;
}

/** The body of a send: the words, and no ping to anyone (`allowed_mentions` empty), whatever the words hold. */
export function messageBody(text: string): Record<string, unknown> {
  return { content: text, allowed_mentions: { parse: [] } };
}

export function json(answer: HttpAnswer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(answer.body.toString('utf8'));
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Discord's own words for an answer, for the log and support only. Never holds the webhook's token. */
export function said(answer: HttpAnswer): string {
  const values = json(answer);
  const parts = [answer.status, values.code, typeof values.message === 'string' ? values.message : undefined].filter((part) => part !== undefined && part !== '');
  return `answered ${parts.join(' ')}`.slice(0, 500);
}

/** Every error code in an answer, the top one and those nested under `errors` (`_errors: [{ code }]`). */
function codesOf(values: Record<string, unknown>): Array<number | string> {
  const codes: Array<number | string> = [];
  if (typeof values.code === 'number') codes.push(values.code);
  const walk = (node: unknown, depth: number) => {
    if (depth > 6 || typeof node !== 'object' || node === null) return;
    for (const [key, value] of Object.entries(node)) {
      if (key === '_errors' && Array.isArray(value)) {
        for (const item of value) if (item && typeof (item as { code?: unknown }).code === 'string') codes.push((item as { code: string }).code);
      } else walk(value, depth + 1);
    }
  };
  walk(values.errors, 0);
  return codes;
}

/**
 * When Discord says to come back: `retry_after` in seconds, or `Retry-After`. Never sooner than a minute, as on every
 * network (the post's job is queued again, not held in a loop), and a minute when Discord names nothing.
 */
function retryAt(answer: HttpAnswer, values: Record<string, unknown>, now: Date): Date {
  const fromBody = typeof values.retry_after === 'number' ? values.retry_after : Number.NaN;
  const fromHeader = Number(answer.headers['retry-after']);
  const seconds = Number.isFinite(fromBody) && fromBody >= 0 ? fromBody : Number.isFinite(fromHeader) && fromHeader >= 0 ? fromHeader : Number.NaN;
  const wait = Number.isFinite(seconds) ? Math.min(Math.max(seconds * 1000, DEFAULT_WAIT_MS), 24 * 3_600_000) : DEFAULT_WAIT_MS;
  return new Date(now.getTime() + Math.ceil(wait));
}

const receiptId = (id: unknown): id is string => typeof id === 'string' && SNOWFLAKE.test(id) && !id.startsWith('0');

/**
 * What each answer to Execute Webhook (`wait=true`) means. Discord's codes, from `opcodes-and-status-codes.mdx`:
 * 10015 Unknown webhook, 50027 Invalid webhook token, 50001 Missing access, 50013 Missing permissions, 50035 Invalid
 * form body, 50006 Empty message, 40005 Too large, 20016 Slowmode, 20028 and 20029 write limits, 200000 and 240000
 * blocked by the server's filters, 220001 to 220003 forum channels, 130000 overloaded.
 */
export function classifyDiscordAnswer(answer: HttpAnswer, hook: Pick<WebhookSecrets, 'guildId' | 'channelId' | 'webhookId'>, now: Date, imageCount = 0): Outcome {
  const detail = said(answer);
  const values = json(answer);
  const codes = codesOf(values);
  const has = (...wanted: Array<number | string>) => codes.some((code) => wanted.includes(code));

  if (answer.status === 200) {
    // Only this webhook can prove a move. Never build a message link using a guessed channel.
    const channel = values.channel_id;
    if (values.webhook_id !== hook.webhookId || !receiptId(channel)) return { kind: 'unknown', detail: 'unverified webhook or channel' };
    const moved = channel !== hook.channelId ? { thenReconnect: true } : {};
    if (!receiptId(values.id)) return { kind: 'unknown', detail: 'unverified message id', ...moved };
    // Discord replaces each multipart index with a new attachment id. Check the whole set, not just the message.
    const files = values.attachments;
    if (imageCount > 0 || files !== undefined) {
      const ids = Array.isArray(files) ? files.map((file: unknown) => (file as { id?: unknown } | null)?.id) : [];
      if (!Array.isArray(files) || ids.length !== imageCount || !ids.every(receiptId) || new Set(ids).size !== imageCount) {
        return { kind: 'unknown', detail: 'unverified message attachments', ...moved };
      }
    }
    return { kind: 'posted', externalId: values.id, url: messageAddress(hook.guildId, channel, values.id), ...moved };
  }
  // 204 comes only without `wait=true`: the message may or may not have been saved.
  if (answer.status === 204) return { kind: 'unknown', detail };
  if (answer.status === 429) return { kind: 'limited', retryAt: retryAt(answer, values, now), detail };
  // A refusal with none of Discord's codes came from in front of Discord (a block of Builtiz's address, an edge page),
  // not from the channel: nothing was written, and no channel is marked for it. Tried again in an hour; after a day of
  // them the engine holds the network and tells the owner (`fromEdge`).
  if ((answer.status === 401 || answer.status === 403 || answer.status === 404) && codes.length === 0) {
    return { kind: 'limited', retryAt: new Date(now.getTime() + EDGE_WAIT_MS), detail, fromEdge: true };
  }
  // The webhook was deleted in the server: connect the channel again. Discord asks that a 404 webhook is never called
  // again, so nothing checks it first.
  if (answer.status === 404 || has(10015)) return { kind: 'auth', expired: false, problem: 'needs_reconnecting', detail };
  // The token was refused: checked once (Get Webhook with Token) before the account is marked, then sent once more.
  if (answer.status === 401 || has(50027)) return { kind: 'auth', expired: true, problem: 'needs_reconnecting', detail };
  // The webhook can no longer post in its channel (its permissions, or the channel locked), or the channel is a forum
  // or media channel, where every post would open a thread (decided 8 Dec 2026: text and announcement channels only).
  // On hold until the person fixes the channel or connects a text channel.
  if (answer.status === 403 || has(220001, 220002, 220003, 220004)) return { kind: 'auth', expired: false, problem: 'account_cannot_post', detail };
  // Slowmode and the channel's or server's write limits: Discord refused before writing; it names its wait.
  if (has(20016, 20028, 20029)) return { kind: 'limited', retryAt: retryAt(answer, values, now), detail };
  if (answer.status === 400 || answer.status === 413) {
    // A send with images that is too large is too large for its files (the words alone are far below any limit):
    // 40005 "Request entity too large", 50045 "File uploaded exceeds the maximum size".
    if (imageCount > 0 && (answer.status === 413 || has(40005, 50045))) return { kind: 'rejected', problem: 'image_too_large', detail };
    // 50046 "Invalid file uploaded", 50123 "The provided file type is invalid": an image Discord would not take.
    if (imageCount > 0 && has(50046, 50123)) return { kind: 'rejected', problem: 'image_refused', detail };
    if (has('BASE_TYPE_MAX_LENGTH', 40005) || answer.status === 413) return { kind: 'rejected', problem: 'too_long', detail };
    // The server's filters, an empty message, anything else in the form.
    return { kind: 'rejected', problem: 'refused', detail };
  }
  // A server error, a busy Discord, a cut answer: it may have been saved, and nothing can ask. Never sent again unasked.
  return { kind: 'unknown', detail };
}

/**
 * A send with images: one multipart body, the words and the `attachments` in `payload_json` (the same body as a send of
 * words alone, so `allowed_mentions` still pings nobody), each file as `files[n]`. A description is sent only when
 * there is one. The file names are Builtiz's (`image-1.jpg`), never the person's.
 */
export async function imagesBody(text: string, images: readonly WebhookImage[]): Promise<{ bytes: Uint8Array; contentType: string; imageCount: number }> {
  const attachments = images.map((image, at) => ({ id: at, filename: imageFilename(at, image.contentType), ...(image.description ? { description: image.description } : {}) }));
  const files = images.map((image, at) => ({ name: `files[${at}]`, filename: attachments[at]!.filename, contentType: image.contentType, bytes: image.bytes }));
  return { ...(await multipart({ payload_json: JSON.stringify({ ...messageBody(text), attachments }) }, files)), imageCount: images.length };
}

/**
 * One send. Never retries. `form`: the multipart body of a send with images (`imagesBody`), built before the arm;
 * without it, the words alone as JSON.
 */
export async function executeWebhook(http: Http, apiUrl: string, hook: WebhookSecrets, text: string, now: () => Date, signal?: AbortSignal, form?: Awaited<ReturnType<typeof imagesBody>>): Promise<Outcome> {
  let answer: HttpAnswer;
  try {
    answer = await http.request({
      method: 'POST',
      url: `${webhookAddress(apiUrl, hook)}?wait=true`,
      ...(form ? { bytes: form.bytes, headers: { 'content-type': form.contentType } } : { json: messageBody(text) }),
      timeoutMs: SEND_TIMEOUT_MS + (form ? Math.ceil(form.bytes.length * SEND_MS_PER_BYTE) : 0),
      // The answer names each attachment: more to read than a message of words.
      maxBytes: form ? 1_000_000 : 200_000,
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error), hook.webhookToken);
    return error instanceof HttpFailure && !error.sent ? { kind: 'not_sent', detail: message } : { kind: 'unknown', detail: message };
  }
  return classifyDiscordAnswer(answer, hook, now(), form?.imageCount);
}

/** A message for the log never holds the webhook's token, even when an error names the address it called. */
export function scrub(message: string, token: string): string {
  return token ? message.split(token).join('[token]') : message;
}
