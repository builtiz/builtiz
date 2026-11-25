import { buildLinkPreview, type Http } from '@builtiz/connectors';
import type { LinkPreview } from '@builtiz/contracts';

/**
 * Link previews for the composer: the card a network shows under a link. The page is read by the same code
 * that builds the card at post time (`buildLinkPreview`), through the guarded client, so neither the link nor a
 * redirect can reach a machine inside our own network.
 */

/** The largest picture sent with a preview, as a `data:` address. A larger one is left out. */
export const PREVIEW_IMAGE_BYTES = 150_000;
/** How long one page's answer is kept, and how many pages are kept. A page with nothing to show is kept less long. */
const KEEP_MS = 10 * 60_000;
const KEEP_EMPTY_MS = 2 * 60_000;
const KEEP_MAX = 500;
/** The longest a whole preview may take: the page, its redirects and its picture. */
const READ_MS = 8_000;

type Kept = { at: number; ms: number; preview: LinkPreview | undefined };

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

/**
 * Reads link previews and keeps each answer for 10 minutes, so typing a link does not read the page again.
 * Holds at most 500 pages: the one read longest ago goes first. Two asks for one page at once share one read.
 */
export class LinkPreviews {
  private readonly kept = new Map<string, Kept>();
  private readonly reading = new Map<string, Promise<LinkPreview | undefined>>();

  constructor(
    private readonly http: Http,
    private readonly now: () => number = Date.now,
  ) {}

  async preview(url: URL): Promise<LinkPreview | undefined> {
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
    const pending = read(this.http, url)
      .then((preview) => {
        this.keep(key, { at: this.now(), ms: preview ? KEEP_MS : KEEP_EMPTY_MS, preview });
        return preview;
      })
      .finally(() => this.reading.delete(key));
    this.reading.set(key, pending);
    return pending;
  }

  private keep(key: string, value: Kept): void {
    this.kept.delete(key);
    this.kept.set(key, value);
    while (this.kept.size > KEEP_MAX) this.kept.delete(this.kept.keys().next().value!);
  }
}
