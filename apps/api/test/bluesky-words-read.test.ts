import { connectors as realConnectors, type CallContext, type Connector } from '@builtiz/connectors';
import { startBlueskyStandIn, type BlueskyStandIn } from '@builtiz/connectors/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tidFloor } from '../../../packages/connectors/src/bluesky/tid.js';
import { guardedHttp } from '../src/networks/guarded-http.js';

/**
 * Bluesky's read by words, for a post restored from a backup made before it was sent: the copy has no key for it
 * (docs/backup-and-restore.md). "Absent" must be true, since it decides whether the person is told the post is missing.
 */
let stand: BlueskyStandIn;
let connector: Connector;
let ctx: CallContext;
let did: string;

beforeAll(async () => {
  stand = await startBlueskyStandIn();
  const account = stand.addAccount('builder.test', 'abcd-efgh-ijkl-mnop', 'A builder');
  did = account.did;
  connector = realConnectors({ bluesky: { handleLookupUrl: stand.url, plcUrl: `${stand.url}/plc` } }).bluesky;
  const base = { http: guardedHttp({ allowLocal: true }), resolveTxt: async () => [], now: () => new Date() };
  const connection = await connector.connect!({ handle: account.handle, password: account.appPassword }, base);
  ctx = { ...base, account: { ...connection.account, id: 'row' }, secrets: connection.secrets } as unknown as CallContext;
});
beforeEach(() => {
  stand.records.length = 0;
});
afterAll(() => stand.close());

const HOUR = 3_600_000;
const due = new Date('2026-12-13T09:00:00Z');
/** A record as Builtiz, or the person's own app, would have made it at `at`: its key holds that time. */
function record(text: string, at: Date, rkey = tidFloor(at.getTime())) {
  stand.records.push({ did, rkey, record: { $type: 'app.bsky.feed.post', text, createdAt: at.toISOString() } });
  return rkey;
}
const find = (text: string, sentAfter = due) => connector.findPostByWords!(ctx, { text, sentAfter });

describe("Bluesky's read by words", () => {
  it('takes the same words as the post only with as many images as the post has; with another number it cannot say', async () => {
    const withImages = record('Shipped today', new Date(due.getTime() + 2_000));
    stand.records.at(-1)!.record.embed = { $type: 'app.bsky.embed.images', images: [{ alt: '', image: {} }, { alt: '', image: {} }] };
    // Never "absent": the restored copy may be older than the person's last change to the images.
    expect(await find('Shipped today')).toBe('cannot_check');
    expect(await connector.findPostByWords!(ctx, { text: 'Shipped today', sentAfter: due, imageCount: 1 })).toBe('cannot_check');
    expect(await connector.findPostByWords!(ctx, { text: 'Shipped today', sentAfter: due, imageCount: 2 })).toMatchObject({ url: `https://bsky.app/profile/${did}/post/${withImages}` });
  });

  it('finds the post made after its time, with its address', async () => {
    record('An older post', new Date(due.getTime() - 5 * HOUR));
    const rkey = record('Shipped today', new Date(due.getTime() + 2_000));
    record('A newer post', new Date(due.getTime() + HOUR));
    expect(await find('Shipped today')).toEqual({ externalId: `at://${did}/app.bsky.feed.post/${rkey}`, url: `https://bsky.app/profile/${did}/post/${rkey}` });
  });

  it('never takes the same words posted before the post\'s time', async () => {
    record('Shipped today', new Date(due.getTime() - 60_000));
    record('Something after', new Date(due.getTime() + 60_000));
    expect(await find('Shipped today')).toBe('absent');
  });

  it('answers absent for an account with no records, and for other words', async () => {
    expect(await find('Shipped today')).toBe('absent');
    record('Something else', new Date(due.getTime() + 1_000));
    expect(await find('Shipped today')).toBe('absent');
  });

  it('reads on past the first page, and stops at the first record older than the post\'s time', async () => {
    for (let i = 900; i > 0; i -= 1) record(`before ${i}`, new Date(due.getTime() - HOUR - i * 1_000));
    const rkey = record('Shipped today', new Date(due.getTime() + 1_000));
    for (let i = 0; i < 250; i += 1) record(`after ${i}`, new Date(due.getTime() + 60_000 + i * 1_000));
    expect(await find('Shipped today')).toMatchObject({ url: `https://bsky.app/profile/${did}/post/${rkey}` });
    stand.records.splice(900, 1);
    expect(await find('Shipped today')).toBe('absent');
  });

  it('cannot say when more posts were made since than it reads: never absent on a cut-off read', async () => {
    record('Shipped today', new Date(due.getTime() + 1_000));
    for (let i = 0; i < 520; i += 1) record(`after ${i}`, new Date(due.getTime() + 60_000 + i * 1_000));
    expect(await find('Shipped today')).toBe('cannot_check');
  });

  it('cannot say when the records do not come newest key first', async () => {
    record('one', new Date(due.getTime() + 1_000), 'self');
    record('two', new Date(due.getTime() + 2_000), 'self');
    expect(await find('Shipped today')).toBe('cannot_check');
  });

  it('finds a post whose own time is a few seconds before the post\'s time (two clocks), by a key up to 5 minutes older', async () => {
    const at = new Date(due.getTime() - 5_000);
    const rkey = record('Shipped today', at, tidFloor(due.getTime() - 4 * 60_000));
    expect(await find('Shipped today')).toMatchObject({ url: `https://bsky.app/profile/${did}/post/${rkey}` });
  });

  it('cannot say for an account the server no longer holds: the person is asked, and no read is tried for ever', async () => {
    const gone = { ...ctx, account: { ...ctx.account, networkAccountId: 'did:plc:goneaway' } } as CallContext;
    expect(await connector.findPostByWords!(gone, { text: 'Shipped today', sentAfter: due })).toBe('cannot_check');
  });

  it('a read that fails throws, so the check is tried again', async () => {
    stand.failReads(1);
    await expect(find('Shipped today')).rejects.toThrow(/read answered 503/);
  });
});
