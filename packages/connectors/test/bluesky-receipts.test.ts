import { describe, expect, it } from 'vitest';
import { blueskyConnector, classifyCreate } from '../src/bluesky/connector.js';
import { startBlueskyStandIn } from '../src/testing/bluesky-stand-in.js';

const account = { networkAccountId: 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa', handle: 'a.test', name: '', serverUrl: 'https://pds.test' };
const postKey = '3k22222222222';
const collection = 'app.bsky.feed.post';
const uri = `at://${account.networkAccountId}/${collection}/${postKey}`;
const cid = 'bafyreidfayvfuwqa7qlnopdjiqrxzs6blmoeu4rujcjtnci5beludirz2a';
const now = new Date('2026-11-22T12:00:00Z');
const value = { $type: collection, text: 'Previously approved words', createdAt: now.toISOString() };
const answer = (status: number, data: unknown) => ({ status, headers: {}, body: Buffer.from(JSON.stringify(data)) });

describe('Bluesky post receipts', () => {
  it('confirms a create that returned the expected URI and a record CID', () => {
    expect(classifyCreate(answer(200, { uri, cid }), account, postKey, now)).toMatchObject({ kind: 'posted', externalId: uri });
  });

  it.each([
    ['no receipt', {}],
    ['wrong repository', { uri: uri.replace(account.networkAccountId, 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'), cid }],
    ['wrong collection', { uri: uri.replace(collection, 'app.bsky.feed.like'), cid }],
    ['wrong key', { uri: `${uri}a`, cid }],
    ['missing CID', { uri }],
    ['invalid CID', { uri, cid: 'bafyrei' }],
  ])('leaves a create with %s unconfirmed', (_reason, data) => {
    expect(classifyCreate(answer(200, data), account, postKey, now).kind).toBe('unknown');
  });

  async function find(status: number, data: unknown, imageCount?: number, text = value.text) {
    return blueskyConnector().findPost({ account, secrets: {}, now: () => now, resolveTxt: async () => [], http: { request: async () => answer(status, data) } },
      { postKey, text, sentAfter: now, ...(imageCount === undefined ? {} : { imageCount }) });
  }

  it('recognizes the exact record without an optional response CID', async () => {
    await expect(find(200, { uri, value })).resolves.toMatchObject({ externalId: uri });
  });

  it.each([
    ['no record', {}],
    ['wrong URI', { uri: `${uri}a`, value }],
    ['missing value', { uri, cid }],
    ['wrong record type', { uri, value: { ...value, $type: 'app.bsky.feed.like' } }],
    ['missing text', { uri, value: { ...value, text: undefined } }],
    ['invalid creation date', { uri, value: { ...value, createdAt: 'yesterday' } }],
  ])('leaves an exact read with %s unresolved', async (_reason, data) => {
    await expect(find(200, data)).rejects.toThrow();
  });

  it('checks the expected image count on an exact read when Builtiz sent images', async () => {
    const image = { alt: 'A preview', image: { $type: 'blob', ref: { $link: 'bafkreibnoookhbfstdzsjpofutq3rbv6lzr7dje5zola2uxn5f3bnhu6le' }, mimeType: 'image/png', size: 10 } };
    const withImage = { ...value, embed: { $type: 'app.bsky.embed.images', images: [image] } };
    await expect(find(200, { uri, value: withImage }, 1)).resolves.toMatchObject({ externalId: uri });
    await expect(find(200, { uri, value: { ...withImage, text: '' } }, 1, '')).resolves.toMatchObject({ externalId: uri });
    await expect(find(200, { uri, value: withImage }, 2)).resolves.toBe('cannot_check');
    await expect(find(200, { uri, value }, 1)).resolves.toBe('cannot_check');
    await expect(find(200, { uri, value: withImage })).resolves.toBe('cannot_check');
    await expect(find(200, { uri, value: { ...value, text: 'Other words' } })).resolves.toBe('cannot_check');
    for (const invalid of [null, {}, { image: { ref: {} } }]) {
      await expect(find(200, { uri, value: { ...value, embed: { ...withImage.embed, images: [invalid] } } }, 1)).resolves.toBe('cannot_check');
    }
  });

  it('only accepts the provider’s explicit record-not-found error as absence', async () => {
    await expect(find(400, { error: 'RecordNotFound' })).resolves.toBe('absent');
    await expect(find(404, { error: 'RecordNotFound' })).rejects.toThrow();
    await expect(find(400, { error: 'InvalidRequest' })).rejects.toThrow();
    await expect(find(400, { error: ['RecordNotFound'] })).rejects.toThrow();
  });

  it('publishes and reads back a record against the local stand-in', async () => {
    const stand = await startBlueskyStandIn();
    try {
      const person = stand.addAccount(account.handle);
      const session = await fetch(`${stand.url}/xrpc/com.atproto.server.createSession`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: person.did, password: person.appPassword }),
      });
      const { accessJwt } = await session.json() as { accessJwt: string };
      const connector = blueskyConnector();
      const ctx = {
        account: { ...account, networkAccountId: person.did, serverUrl: stand.url }, secrets: { accessJwt }, now: () => now, resolveTxt: async () => [],
        http: {
          async request({ url, method, headers, json }: import('../src/contract.js').HttpRequest) {
            const reply = await fetch(url, { method, ...(headers ? { headers } : {}), ...(json ? { body: JSON.stringify(json) } : {}) });
            return { status: reply.status, headers: {}, body: Buffer.from(await reply.arrayBuffer()) };
          },
        },
      };
      const published = await connector.publish(ctx, { record: { ...value, text: 'A post from Builtiz' } }, postKey);
      const found = await connector.findPost(ctx, { postKey, text: 'A post from Builtiz', sentAfter: now });
      expect(published).toMatchObject({ kind: 'posted', externalId: `at://${person.did}/${collection}/${postKey}` });
      expect(found).toMatchObject({ externalId: `at://${person.did}/${collection}/${postKey}` });
    } finally {
      await stand.close();
    }
  });
});
