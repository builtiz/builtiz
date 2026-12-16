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

  it('says how much of the whole file is sent, counting the parts sent before', async () => {
    // The first and the last part are still to send: the 4 bytes between them arrived in an earlier try.
    const said: number[] = [];
    await putParts([parts[0]!, parts[2]!], file, (part) => said.push(part), undefined, async (_url, _body, _type, onProgress) => onProgress(0.5), noWait);
    expect(said).toEqual([0.6, 0.9, 1]);
  });

  it('takes its abort listener off the signal after each part, so a long video leaves none behind', async () => {
    const signal = new AbortController().signal;
    let listening = 0;
    const add = signal.addEventListener.bind(signal);
    const remove = signal.removeEventListener.bind(signal);
    signal.addEventListener = ((...args: Parameters<typeof add>) => (listening += 1, add(...args))) as typeof signal.addEventListener;
    signal.removeEventListener = ((...args: Parameters<typeof remove>) => (listening -= 1, remove(...args))) as typeof signal.removeEventListener;
    const requests: Array<{ onload: () => void; status: number }> = [];
    class FakeRequest {
      status = 200;
      upload = { onprogress: null as unknown };
      onload = () => undefined;
      onerror = () => undefined;
      onabort = () => undefined;
      open() {}
      setRequestHeader() {}
      abort() {}
      send() {
        requests.push(this);
        queueMicrotask(() => this.onload());
      }
    }
    const before = globalThis.XMLHttpRequest;
    globalThis.XMLHttpRequest = FakeRequest as unknown as typeof XMLHttpRequest;
    try {
      await putParts(parts, file, () => undefined, signal, undefined, noWait);
    } finally {
      globalThis.XMLHttpRequest = before;
    }
    expect(requests).toHaveLength(3);
    expect(listening).toBe(0);
  });
});
