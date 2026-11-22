import { Parser } from 'htmlparser2';
import { HttpFailure, type Http, type HttpAnswer } from './contract.js';

/** What a link preview shows. Built by Builtiz for networks that build none themselves. */
export interface LinkPreview {
  uri: string;
  title: string;
  description: string;
  image?: { bytes: Buffer; mimeType: string };
}

const PAGE_BYTES = 500_000;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const AGENT = 'Builtiz link preview (+https://builtiz.com)';

/** Follows at most 3 redirects, each through the guarded client, so a redirect cannot lead inside our own network. */
async function get(http: Http, url: string, accept: string, maxBytes: number, cut: boolean, signal?: AbortSignal): Promise<HttpAnswer & { url: string }> {
  let current = url;
  for (let hop = 0; hop < 4; hop += 1) {
    const answer = await http.request({
      method: 'GET',
      url: current,
      headers: { accept, 'user-agent': AGENT },
      timeoutMs: 4_000,
      maxBytes,
      ...(cut ? { cut: true } : {}),
      ...(signal ? { signal } : {}),
    });
    const location = answer.headers.location;
    if (answer.status >= 300 && answer.status < 400 && location) {
      const next = new URL(location, current);
      if (next.protocol !== 'https:' && next.protocol !== 'http:') throw new HttpFailure(true, 'redirect to another kind of address');
      current = next.toString();
      continue;
    }
    return { ...answer, url: current };
  }
  throw new HttpFailure(true, 'too many redirects');
}

/** The title, description and image address a page gives for itself. Reads the page's head only. */
export function readPage(html: string): { title: string; description: string; image: string } {
  const meta = new Map<string, string>();
  let title = '';
  let inTitle = false;
  let done = false;
  const parser = new Parser(
    {
      onopentag(name, attributes) {
        if (done) return;
        if (name === 'title') inTitle = true;
        if (name === 'body') done = true;
        if (name === 'meta') {
          const key = (attributes.property ?? attributes.name ?? '').toLowerCase();
          if (key && attributes.content && !meta.has(key)) meta.set(key, attributes.content);
        }
      },
      ontext(value) {
        if (inTitle && !done) title += value;
      },
      onclosetag(name) {
        if (name === 'title') inTitle = false;
        if (name === 'head') done = true;
      },
    },
    { decodeEntities: true },
  );
  parser.write(html);
  parser.end();
  const first = (...keys: string[]) => keys.map((key) => meta.get(key)?.trim()).find(Boolean) ?? '';
  const cut = (value: string, max: number) => Array.from(value.replace(/\s+/g, ' ').trim()).slice(0, max).join('');
  return {
    title: cut(first('og:title', 'twitter:title') || title, 300),
    description: cut(first('og:description', 'twitter:description', 'description'), 1000),
    image: first('og:image:secure_url', 'og:image', 'twitter:image'),
  };
}

/**
 * Reads a page and answers its preview, or undefined when the page gives
 * nothing to show. It never throws: a post is never stopped by its preview.
 */
export async function buildLinkPreview(http: Http, uri: string, imageMaxBytes: number, signal?: AbortSignal): Promise<LinkPreview | undefined> {
  try {
    const page = await get(http, uri, 'text/html,application/xhtml+xml', PAGE_BYTES, true, signal);
    if (page.status !== 200 || !(page.headers['content-type'] ?? '').includes('html')) return undefined;
    const { title, description, image } = readPage(page.body.toString('utf8'));
    if (!title) return undefined;
    const preview: LinkPreview = { uri, title, description };
    if (image) {
      try {
        const address = new URL(image, page.url);
        if (address.protocol === 'https:' || address.protocol === 'http:') {
          const picture = await get(http, address.toString(), 'image/*', imageMaxBytes, false, signal);
          const mimeType = (picture.headers['content-type'] ?? '').split(';')[0]!.trim().toLowerCase();
          if (picture.status === 200 && IMAGE_TYPES.includes(mimeType) && picture.body.length > 0) preview.image = { bytes: picture.body, mimeType };
        }
      } catch {
        // No image: the preview still has its words.
      }
    }
    return preview;
  } catch {
    return undefined;
  }
}
