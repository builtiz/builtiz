import { buildLinkPreview, type Http } from '@builtiz/connectors';
import type { LinkPreview } from '@builtiz/contracts';

/**
 * Link previews for the composer: the card a network shows under a link. The page is read by the same code
 * that builds the card at post time (`buildLinkPreview`), through the guarded client, so neither the link nor a
 * redirect can reach a machine inside our own network.
 */

/** The largest picture sent with a preview, as a `data:` address. A larger one is left out. */
export const PREVIEW_IMAGE_BYTES = 150_000;
/** How long one page's answer is kept. A page with nothing to show is kept less long. */
const KEEP_MS = 10 * 60_000;
const KEEP_EMPTY_MS = 2 * 60_000;
/** The longest a whole preview may take: the page, its redirects and its picture. */
const READ_MS = 8_000;

/** What one server holds and allows. Tests pass smaller numbers. */
export interface PreviewLimits {
  /** Most pages kept. */
  keepMax: number;
  /** Most characters kept across all pages, pictures included (a picture is up to about 200,000): about 8 MB. */
  keepChars: number;
  /** Most pages one account may have read in a minute. An answer already kept, or a read already running, is free. */
  readsPerMinute: number;
  /** Most pages read at once, for everyone. */
  readsAtOnce: number;
}
export const PREVIEW_LIMITS: PreviewLimits = { keepMax: 500, keepChars: 8_000_000, readsPerMinute: 30, readsAtOnce: 16 };
const MINUTE_MS = 60_000;

type Kept = { at: number; ms: number; preview: LinkPreview | undefined; chars: number };

/** The answer when a new read is not allowed now: the account read many pages this minute, or the server is busy. */
export const TOO_MANY = 'too_many' as const;

/** The address's host without `www.`. */
const siteOf = (url: URL) => url.hostname.replace(/^www\./i, '');

async function read(http: Http, url: URL): Promise<LinkPreview | undefined> {
  const signal = AbortSignal.timeout(READ_MS);
  let found = await buildLinkPreview(http, url.toString(), PREVIEW_IMAGE_BYTES, signal);
  // The guarded client reads only https in production, and most sites answer on both, so a plain http link is
  // read again as https. (Tests and local demos may read http on this machine, so the address as given comes first.)
  if (!found && url.protocol === 'http:' && !signal.aborted) {
    const secure = new URL(url);
    secure.protocol = 'https:';
    found = await buildLinkPreview(http, secure.toString(), PREVIEW_IMAGE_BYTES, signal);
  }
  if (!found) return undefined;
  return {
    url: url.toString(),
    site: siteOf(url),
    title: found.title,
    description: found.description,
    image: found.image ? `data:${found.image.mimeType};base64,${found.image.bytes.toString('base64')}` : null,
  };
}

/** About how much memory a kept answer takes, in characters: its address, words and picture. */
const charsOf = (key: string, preview: LinkPreview | undefined) =>
  key.length + (preview ? preview.site.length + preview.title.length + preview.description.length + (preview.image?.length ?? 0) : 0);

/**
 * Reads link previews and keeps each answer for 10 minutes, so typing a link does not read the page again.
 * Holds at most 500 pages and about 8 MB: the one read longest ago goes first. Two asks for one page at once
 * share one read. A new read is refused (`TOO_MANY`) past 30 a minute for one account, or past 16 at once.
 */
export class LinkPreviews {
  private readonly kept = new Map<string, Kept>();
  private keptChars = 0;
  private readonly reading = new Map<string, Promise<LinkPreview | undefined>>();
  /** Per account, when each of its reads in the last minute started. */
  private readonly readsOf = new Map<string, number[]>();

  constructor(
    private readonly http: Http,
    private readonly now: () => number = Date.now,
    private readonly limits: PreviewLimits = PREVIEW_LIMITS,
  ) {}

  async preview(url: URL, accountId: string): Promise<LinkPreview | undefined | typeof TOO_MANY> {
    const key = url.toString();
    const hit = this.kept.get(key);
    if (hit && this.now() - hit.at < hit.ms) {
      // Read again recently: it moves to the end, so it is the last to go.
      this.kept.delete(key);
      this.kept.set(key, hit);
      return hit.preview;
    }
    const running = this.reading.get(key);
    if (running) return running;
    if (this.reading.size >= this.limits.readsAtOnce || !this.mayRead(accountId)) return TOO_MANY;
    const pending = read(this.http, url)
      .then((preview) => {
        this.keep(key, { at: this.now(), ms: preview ? KEEP_MS : KEEP_EMPTY_MS, preview, chars: charsOf(key, preview) });
        return preview;
      })
      .finally(() => this.reading.delete(key));
    this.reading.set(key, pending);
    return pending;
  }

  /** Counts a read for the account, or answers false when it has read its limit this minute. */
  private mayRead(accountId: string): boolean {
    const since = this.now() - MINUTE_MS;
    const recent = (this.readsOf.get(accountId) ?? []).filter((at) => at > since);
    if (recent.length >= this.limits.readsPerMinute) {
      this.readsOf.set(accountId, recent);
      return false;
    }
    recent.push(this.now());
    // Accounts with no read in the last minute are forgotten, so the map holds only those reading now.
    this.readsOf.delete(accountId);
    for (const [other, times] of this.readsOf) {
      if ((times.at(-1) ?? 0) > since) break;
      this.readsOf.delete(other);
    }
    this.readsOf.set(accountId, recent);
    return true;
  }

  private keep(key: string, value: Kept): void {
    const before = this.kept.get(key);
    if (before) {
      this.keptChars -= before.chars;
      this.kept.delete(key);
    }
    this.kept.set(key, value);
    this.keptChars += value.chars;
    while (this.kept.size > this.limits.keepMax || (this.keptChars > this.limits.keepChars && this.kept.size > 1)) {
      const [oldest, gone] = this.kept.entries().next().value!;
      this.kept.delete(oldest);
      this.keptChars -= gone.chars;
    }
  }
}
