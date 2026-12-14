import { describe, expect, it } from 'vitest';
import { ApiProblem } from './drafts-api';
import { putParts } from './media-api';

const parts = [0, 1, 2].map((index) => ({ number: index + 1, start: index * 4, bytes: index === 2 ? 2 : 4, url: `https://storage.test/p${index + 1}` }));
const file = new Blob([new Uint8Array(10)]);
const noWait = async () => undefined;

describe('sending a video in parts', () => {
  it('sends each part once, in order, with its own bytes', async () => {
    const sent: string[] = [];
    await putParts(parts, file, () => undefined, undefined, async (url, body) => void sent.push(`${url.split('/').pop()} ${(body as Blob).size}`), noWait);
    expect(sent).toEqual(['p1 4', 'p2 4', 'p3 2']);
  });

  it('sends a part again after a blip, and goes on with the rest', async () => {
    const sent: string[] = [];
    let blips = 2;
    await putParts(parts, file, () => undefined, undefined, async (url) => {
      sent.push(url.split('/').pop()!);
      if (url.endsWith('p2') && blips-- > 0) throw new ApiProblem(0);
    }, noWait);
    expect(sent).toEqual(['p1', 'p2', 'p2', 'p2', 'p3']);
  });

  it('gives up on a part after 4 tries, and at once on a refusal storage means', async () => {
    let tries = 0;
    await expect(putParts(parts, file, () => undefined, undefined, async () => {
      tries += 1;
      throw new ApiProblem(503);
    }, noWait)).rejects.toMatchObject({ status: 503 });
    expect(tries).toBe(4);
    tries = 0;
    await expect(putParts(parts, file, () => undefined, undefined, async () => {
      tries += 1;
      throw new ApiProblem(403);
    }, noWait)).rejects.toMatchObject({ status: 403 });
    expect(tries).toBe(1);
  });
});
