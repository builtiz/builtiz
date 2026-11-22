import { ConnectRefused, HttpFailure, type BaseContext } from '../contract.js';

export interface BlueskyConfig {
  /** Where a `did:plc` account's record is read. */
  plcUrl: string;
  /**
   * For tests and local demos only: a server that answers handle lookups, in
   * place of DNS and the handle's own address.
   */
  handleLookupUrl?: string;
}

export const BLUESKY_DEFAULTS: BlueskyConfig = { plcUrl: 'https://plc.directory' };

const HANDLE = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/;
const DID = /^did:(plc:[a-z2-7]{24}|web:[a-z0-9.-]+)$/;

/** True for text in the shape of a handle. */
export function isHandle(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 253 && HANDLE.test(value);
}

/**
 * What a person typed, as a handle: without the @, without the profile address
 * around it, in small letters. A name with no dot is taken as a bsky.social name.
 */
export function readHandle(typed: string): string {
  let handle = typed.trim().toLowerCase();
  // A pasted profile address: the handle is the part after /profile/.
  const profile = /^https?:\/\/bsky\.app\/profile\/([^/?#]+)/.exec(handle);
  if (profile) handle = profile[1]!;
  handle = handle.replace(/^@/, '');
  if (handle && !handle.includes('.') && /^[a-z0-9-]+$/.test(handle)) handle = `${handle}.bsky.social`;
  if (handle.length > 253 || !HANDLE.test(handle)) throw new ConnectRefused('handle_shape', 'not a handle');
  return handle;
}

const text = (body: Buffer) => body.toString('utf8');

function json(body: Buffer): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text(body));
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** The permanent id behind a handle, or undefined when the handle leads nowhere. */
export async function resolveHandle(handle: string, ctx: BaseContext, config: BlueskyConfig): Promise<string | undefined> {
  if (config.handleLookupUrl) {
    const url = new URL('/xrpc/com.atproto.identity.resolveHandle', config.handleLookupUrl);
    url.searchParams.set('handle', handle);
    const answer = await ctx.http.request({ method: 'GET', url: url.toString(), timeoutMs: 5_000, maxBytes: 10_000 });
    const did = json(answer.body).did;
    return answer.status === 200 && typeof did === 'string' && DID.test(did) ? did : undefined;
  }
  // The handle's own DNS record, then its own web address. Either is the owner saying "this is me".
  try {
    const named = new Set((await ctx.resolveTxt(`_atproto.${handle}`)).filter((record) => record.startsWith('did=')).map((record) => record.slice(4).trim()));
    // Two records that name different accounts name none.
    if (named.size > 1) return undefined;
    for (const did of named) if (DID.test(did)) return did;
  } catch {
    // No record: try the web address.
  }
  try {
    const answer = await ctx.http.request({ method: 'GET', url: `https://${handle}/.well-known/atproto-did`, timeoutMs: 5_000, maxBytes: 1_000 });
    const did = text(answer.body).trim();
    return answer.status === 200 && DID.test(did) ? did : undefined;
  } catch (error) {
    if (error instanceof HttpFailure) return undefined;
    throw error;
  }
}

/**
 * Where an account's data lives, read from the account's own record. The
 * record must name the handle back, so a handle cannot point at someone
 * else's account.
 */
export async function resolveServer(did: string, handle: string, ctx: BaseContext, config: BlueskyConfig): Promise<string | undefined> {
  const url = did.startsWith('did:plc:') ? `${config.plcUrl.replace(/\/$/, '')}/${did}` : `https://${did.slice('did:web:'.length)}/.well-known/did.json`;
  const answer = await ctx.http.request({ method: 'GET', url, timeoutMs: 5_000, maxBytes: 100_000 });
  if (answer.status !== 200) return undefined;
  const doc = json(answer.body);
  // The account's handle is the first at:// name in its record. Only that one counts.
  const names = Array.isArray(doc.alsoKnownAs) ? doc.alsoKnownAs : [];
  if (names.find((name) => typeof name === 'string' && name.startsWith('at://')) !== `at://${handle}`) return undefined;
  const services = Array.isArray(doc.service) ? (doc.service as Array<Record<string, unknown>>) : [];
  const server = services.find((s) => typeof s.id === 'string' && s.id.endsWith('#atproto_pds') && s.type === 'AtprotoPersonalDataServer');
  if (!server || typeof server.serviceEndpoint !== 'string') return undefined;
  try {
    const parsed = new URL(server.serviceEndpoint);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}
