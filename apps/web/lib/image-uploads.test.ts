import { describe, expect, it } from 'vitest';
import { MEDIA_PROBLEMS, type AttachedMedia, type Media, type MediaProblem } from '@builtiz/contracts';
import { capWords, createImageUploads, filesNotReady, tileSaid, isImageFile, refusedWords, uploadTypeOf, type PickedFile, type Upload, type UploadDeps } from './image-uploads';

class Problem extends Error {
  constructor(readonly status: number) {
    super(`status ${status}`);
  }
}

const file = (name: string, type = 'image/jpeg', size = 1000): PickedFile => ({ name, type, size });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await tick();
};

/** A stand-in for the images API and storage. Each file can be held at its PUT, refused by the check, or failed. */
function setup(overrides: Partial<UploadDeps> = {}) {
  const calls: string[] = [];
  const held = new Map<string, () => void>();
  const checks = new Map<string, Array<Media['state']>>();
  const problems = new Map<string, MediaProblem>();
  const fail = new Map<string, number | null>();
  const names = new Map<string, string>();
  let online = true;
  let startHeld: (() => void) | boolean = false;
  let nextId = 1;
  let nextKey = 1;
  const videoIds = new Set<string>();
  /** The parts of each video storage holds, and a video whose sending stops after so many parts. */
  const arrived = new Map<string, Set<number>>();
  const stopAfter = new Map<string, { parts: number; status: number | null }>();
  const gone = new Set<string>();
  const waits: number[] = [];
  const media = (id: string, state: Media['state']): Media => {
    const video = videoIds.has(id);
    return { id, kind: video ? 'video' : 'image', state, problem: state === 'refused' ? problems.get(names.get(id)!) ?? (video ? 'not_a_video' : 'not_an_image') : null, url: state === 'ready' ? `/api/media/${id}/file` : null, contentType: state === 'ready' ? (video ? 'video/mp4' : 'image/jpeg') : null, width: state === 'ready' ? 40 : null, height: state === 'ready' ? 30 : null, bytes: state === 'ready' ? 900 : null, ...(video ? { durationMs: state === 'ready' ? 12_000 : null } : {}) };
  };
  const stateOf = (id: string) => checks.get(names.get(id)!)?.shift() ?? 'ready';
  const ready: AttachedMedia[] = [];
  const released: string[] = [];
  const deps: UploadDeps = {
    api: {
      async start(contentType, bytes) {
        calls.push(`start ${contentType} ${bytes}`);
        const id = `m${nextId++}`;
        if (startHeld) await new Promise<void>((resolve) => (startHeld = resolve));
        if (contentType.startsWith('video/')) {
          videoIds.add(id);
          // Parts of 400 bytes, as the API would answer them.
          const parts = Array.from({ length: Math.ceil(bytes / 400) }, (_, index) => ({ number: index + 1, start: index * 400, bytes: Math.min(400, bytes - index * 400), url: `https://storage.test/${id}?part=${index + 1}` }));
          return { media: media(id, 'uploading'), uploadUrl: null, parts, contentType: contentType as never, expiresAt: '2026-12-13T00:00:00.000Z' };
        }
        return { media: media(id, 'uploading'), uploadUrl: `https://storage.test/${id}`, contentType: contentType as never, expiresAt: '2026-12-13T00:00:00.000Z' };
      },
      async putParts(parts, picked, onProgress) {
        const id = parts[0]!.url.split('/').pop()!.split('?')[0]!;
        names.set(id, picked.name);
        calls.push(`put ${picked.name} in ${parts.map((part) => part.bytes).join('+')}`);
        if (fail.has(picked.name)) {
          const status = fail.get(picked.name)!;
          fail.delete(picked.name);
          throw status === null ? new Error('no answer') : new Problem(status);
        }
        const before = picked.size - parts.reduce((sum, part) => sum + part.bytes, 0);
        let sent = 0;
        const stop = stopAfter.get(picked.name);
        stopAfter.delete(picked.name);
        for (const [index, part] of parts.entries()) {
          if (stop && index === stop.parts) throw stop.status === null ? new Error('no answer') : new Problem(stop.status);
          arrived.set(id, (arrived.get(id) ?? new Set()).add(part.number));
          sent += part.bytes;
          onProgress((before + sent) / picked.size);
        }
      },
      async partsToSend(id, bytes) {
        calls.push(`parts ${id}`);
        if (gone.has(id)) throw new Problem(409);
        const all = Array.from({ length: Math.ceil(bytes / 400) }, (_, index) => ({ number: index + 1, start: index * 400, bytes: Math.min(400, bytes - index * 400), url: `https://storage.test/${id}?part=${index + 1}&again` }));
        return all.filter((part) => !arrived.get(id)?.has(part.number));
      },
      async put(uploadUrl, picked, _contentType, onProgress, signal) {
        const id = uploadUrl.split('/').pop()!;
        names.set(id, picked.name);
        calls.push(`put ${picked.name}`);
        signal?.addEventListener('abort', () => calls.push(`aborted ${picked.name}`), { once: true });
        onProgress(0.5);
        if (fail.has(picked.name)) {
          const status = fail.get(picked.name)!;
          fail.delete(picked.name);
          throw status === null ? new Error('no answer') : new Problem(status);
        }
        if (held.has(picked.name)) await new Promise<void>((resolve) => held.set(picked.name, resolve));
        onProgress(1);
      },
      async done(id, parts) {
        calls.push(parts === undefined ? `done ${names.get(id)}` : `done ${names.get(id)} ${parts} parts`);
        return media(id, stateOf(id));
      },
      async read(id) {
        calls.push(`read ${names.get(id)}`);
        return media(id, stateOf(id));
      },
      async remove(id) {
        calls.push(`delete ${id}`);
      },
    },
    statusOf: (problem) => (problem instanceof Problem ? problem.status : null),
    wait: (ms) => {
      waits.push(ms);
      return tick().then(() => undefined);
    },
    online: () => online,
    newKey: () => `k${nextKey++}`,
    preview: (picked) => `blob:${picked.name}`,
    release: (preview) => void released.push(preview),
    ...overrides,
  };
  const handed: Upload[] = [];
  let full = false;
  const uploads = createImageUploads(deps, (image, upload) => {
    // A draft already full does not take the image.
    if (full) return false;
    ready.push(image);
    handed.push(upload);
    return true;
  });
  return {
    uploads,
    deps,
    forgetPart: (id: string, number: number) => void arrived.get(id)?.delete(number),
    calls,
    ready,
    released,
    names,
    waits,
    hold: (name: string) => void held.set(name, () => undefined),
    release: (name: string) => held.get(name)?.(),
    check: (name: string, states: Array<Media['state']>, problem?: MediaProblem) => {
      checks.set(name, states);
      if (problem) problems.set(name, problem);
    },
    failPut: (name: string, status: number | null) => void fail.set(name, status),
    /** A video's sending stops after `parts` parts arrived. */
    stopAfter: (name: string, parts: number, status: number | null = 0) => void stopAfter.set(name, { parts, status }),
    /** Storage no longer has the video's open upload (the sweep ended it). */
    lose: (id: string) => void gone.add(id),
    setOnline: (value: boolean) => void (online = value),
    holdStart: () => void (startHeld = true),
    fill: () => void (full = true),
    releaseStart: () => typeof startHeld === 'function' && startHeld(),
    tiles: () => uploads.snapshot().map((one) => [one.name, one.state] as const),
  };
}

describe('an image on its way to a draft', () => {
  it('is sent to storage, checked, and handed to the draft only once Builtiz says it is ready', async () => {
    const t = setup();
    t.check('a.jpg', ['checking', 'checking', 'ready']);
    expect(t.uploads.add([file('a.jpg')], 10)).toBeNull();
    expect(t.tiles()).toEqual([['a.jpg', 'uploading']]);
    expect(t.uploads.snapshot()[0]!.preview).toBe('blob:a.jpg');
    await settle();
    expect(t.calls).toEqual(['start image/jpeg 1000', 'put a.jpg', 'done a.jpg', 'read a.jpg', 'read a.jpg']);
    expect(t.ready).toEqual([{ id: 'm1', kind: 'image', url: '/api/media/m1/file', description: '', contentType: 'image/jpeg', width: 40, height: 30, bytes: 900 }]);
    expect(t.tiles()).toEqual([]);
    expect(t.released).toEqual(['blob:a.jpg']);
  });

  it('joins the draft in the order picked, whichever finishes first', async () => {
    const t = setup();
    t.hold('a.jpg');
    t.uploads.add([file('a.jpg'), file('b.jpg'), file('c.jpg')], 10);
    await settle();
    // b and c are checked, and wait for a: nothing is handed over yet, and only a still shows as a tile.
    expect(t.ready).toEqual([]);
    expect(t.tiles()).toEqual([['a.jpg', 'uploading']]);
    t.release('a.jpg');
    await settle();
    expect(t.ready.map((one) => t.names.get(one.id))).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
  });

  it('a refused file keeps its tile with a sentence, and never holds the others back', async () => {
    const t = setup();
    t.check('a.heic', ['checking', 'refused'], 'heic_too_many_pixels');
    t.uploads.add([file('a.heic', ''), file('b.jpg')], 10);
    await settle();
    expect(t.ready.map((one) => t.names.get(one.id))).toEqual(['b.jpg']);
    expect(t.uploads.snapshot()).toMatchObject([{ name: 'a.heic', state: 'refused', problem: 'a.heic is too large to convert. Export it as a JPEG and add it again.', canRetry: false }]);
    t.uploads.remove('k1');
    expect(t.tiles()).toEqual([]);
  });

  it('refuses a file that is not an image Builtiz takes, or over 25 MB, before anything is sent', async () => {
    const t = setup();
    t.uploads.add([file('notes.pdf', 'application/pdf'), file('huge.png', 'image/png', 25_000_001), file('drawing.svg', 'image/svg+xml')], 10);
    await settle();
    expect(t.calls).toEqual([]);
    expect(t.uploads.snapshot().map((one) => one.problem)).toEqual([
      "notes.pdf isn't an image Builtiz takes. Add a JPEG, PNG, GIF, WebP, AVIF or HEIC.",
      'huge.png is over 25 MB. Make it smaller and add it again.',
      "drawing.svg isn't an image Builtiz takes. Add a JPEG, PNG, GIF, WebP, AVIF or HEIC.",
    ]);
  });

  it('adds only as many as the post has room for, and says so in one sentence', () => {
    const t = setup();
    expect(t.uploads.add([file('a.jpg'), file('b.jpg'), file('c.jpg')], 2)).toBe('Added 2. A post holds 10 images.');
    expect(t.tiles().map(([name]) => name)).toEqual(['a.jpg', 'b.jpg']);
    expect(t.uploads.add([file('d.jpg')], 0)).toBe('A post holds 10 images. Remove one to add another.');
    expect(capWords(4)).toBe('Added 4. A post holds 10 images.');
  });

  it('an upload that fails says so and is sent again from the start by "Try again"', async () => {
    const t = setup();
    t.failPut('a.jpg', null);
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    expect(t.uploads.snapshot()).toMatchObject([{ state: 'refused', problem: "a.jpg wasn't uploaded. Check your connection, then try again.", canRetry: true }]);
    expect(t.ready).toEqual([]);
    t.uploads.retry('k1');
    await settle();
    expect(t.calls.filter((call) => call.startsWith('start'))).toHaveLength(2);
    expect(t.ready).toHaveLength(1);
  });

  it('offline, picked files wait and start by themselves when the connection is back', async () => {
    const t = setup();
    t.setOnline(false);
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    expect(t.tiles()).toEqual([['a.jpg', 'waiting']]);
    expect(t.calls).toEqual([]);
    t.setOnline(true);
    t.uploads.resume();
    await settle();
    expect(t.ready).toHaveLength(1);
  });

  it('a connection lost mid-upload leaves the file waiting, not refused', async () => {
    const t = setup();
    t.uploads.add([file('a.jpg')], 10);
    t.failPut('a.jpg', null);
    t.setOnline(false);
    await settle();
    expect(t.tiles()).toEqual([['a.jpg', 'waiting']]);
  });

  it('a file removed while it uploads never reaches the draft', async () => {
    const t = setup();
    t.hold('a.jpg');
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    t.uploads.remove('k1');
    t.release('a.jpg');
    await settle();
    expect(t.ready).toEqual([]);
    expect(t.tiles()).toEqual([]);
  });

  it('"Stop adding" while a file uploads stops the upload and deletes it, so it holds no place among open uploads', async () => {
    const t = setup();
    t.hold('a.jpg');
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    t.uploads.remove('k1');
    await settle();
    expect(t.calls).toContain('aborted a.jpg');
    expect(t.calls).toContain('delete m1');
  });

  it('"Stop adding" before Builtiz has answered with the upload\'s place: it is deleted once it answers, never sent', async () => {
    const t = setup();
    t.holdStart();
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    t.uploads.remove('k1');
    t.releaseStart();
    await settle();
    expect(t.calls).toContain('delete m1');
    expect(t.calls).not.toContain('put a.jpg');
    expect(t.ready).toEqual([]);
  });

  it('"Stop adding" on a checked file still waiting for an earlier one: it is deleted, never handed to the draft', async () => {
    const t = setup();
    t.hold('a.jpg');
    t.uploads.add([file('a.jpg'), file('b.jpg')], 10);
    await settle();
    // b.jpg is checked and ready, held back so the images join in the order picked.
    t.uploads.remove('k2');
    t.release('a.jpg');
    await settle();
    expect(t.calls).toContain('delete m2');
    expect(t.ready.map((one) => one.id)).toEqual(['m1']);
  });

  it('the composer closed while a file uploads: the upload stops and is deleted, so it holds no place among open uploads', async () => {
    const t = setup();
    t.hold('a.jpg');
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    t.uploads.stop();
    await settle();
    expect(t.calls).toContain('aborted a.jpg');
    expect(t.calls).toContain('delete m1');
  });

  it('a checked image the draft has no room for by the time it is ready: it is deleted, not left behind', async () => {
    const t = setup();
    t.fill();
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    expect(t.ready).toEqual([]);
    expect(t.calls).toContain('delete m1');
  });

  it('an upload Builtiz no longer knows (400, 404, 409): its place is deleted before "Try again" starts a new one', async () => {
    for (const status of [400, 404, 409]) {
      const t = setup();
      t.failPut('a.jpg', status);
      t.uploads.add([file('a.jpg')], 10);
      await settle();
      expect(t.calls).toContain('delete m1');
      t.uploads.retry(t.uploads.snapshot()[0]!.key);
      await settle();
      expect(t.ready.map((one) => one.id)).toEqual(['m2']);
    }
  });

  it('too many uploads open at once: said in a sentence, with "Try again"', async () => {
    const never = async (): Promise<never> => {
      throw new Error('not called');
    };
    const t = setup({ api: { start: async () => Promise.reject(new Problem(429)), put: never, putParts: never, partsToSend: never, done: never, read: never, remove: async () => undefined } });
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', canRetry: true, problem: "a.jpg wasn't uploaded. Too many images are uploading. Try again when they finish." });
  });

  it('an account that holds the most images Builtiz keeps: the file is not added, said in a sentence, with no "Try again"', async () => {
    const never = async (): Promise<never> => {
      throw new Error('not called');
    };
    const t = setup({ api: { start: async () => Promise.reject(new Problem(507)), put: never, putParts: never, partsToSend: never, done: never, read: never, remove: async () => undefined } });
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    const [tile] = t.uploads.snapshot();
    expect(tile).toMatchObject({ state: 'refused', canRetry: false, problem: "a.jpg wasn't added. Your account has 2,000 files or 5 GB, the most Builtiz keeps. Builtiz deletes a file 30 days after nothing uses it." });
  });

  it('sends a few files at once, and the next as each finishes', async () => {
    const t = setup({ atOnce: 2 });
    for (const name of ['a.jpg', 'b.jpg']) t.hold(name);
    t.uploads.add([file('a.jpg'), file('b.jpg'), file('c.jpg')], 10);
    await settle();
    expect(t.tiles()).toEqual([['a.jpg', 'uploading'], ['b.jpg', 'uploading'], ['c.jpg', 'waiting']]);
    t.release('a.jpg');
    await settle();
    expect(t.calls).toContain('put c.jpg');
  });

  it('a check that never ends says so, and "Try again" asks about the same file without sending it again', async () => {
    const t = setup({ checkTries: 2 });
    t.check('a.jpg', ['checking', 'checking', 'checking', 'checking', 'ready']);
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    expect(t.uploads.snapshot()).toMatchObject([{ state: 'refused', problem: 'Builtiz is still checking a.jpg. Try again in 1 minute.', canRetry: true }]);
    t.uploads.retry('k1');
    await settle();
    expect(t.calls.filter((call) => call.startsWith('put'))).toHaveLength(1);
    expect(t.ready).toHaveLength(1);
  });

  it('once the composer closed, nothing more is handed to the draft', async () => {
    const t = setup();
    t.hold('a.jpg');
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    t.uploads.stop();
    t.release('a.jpg');
    await settle();
    expect(t.ready).toEqual([]);
    expect(t.released).toEqual(['blob:a.jpg']);
  });
});

describe('a video on its way to a draft', () => {
  const video = (name: string, size = 1000, type = 'video/mp4') => file(name, type, size);

  it('is sent in its parts, said done with how many, then asked about every 3 seconds until it is ready', async () => {
    const t = setup({ videos: () => true });
    t.check('clip.mp4', ['checking', 'checking', 'ready']);
    expect(t.uploads.add([video('clip.mp4')], 10)).toBeNull();
    await settle();
    expect(t.calls).toEqual(['start video/mp4 1000', 'put clip.mp4 in 400+400+200', 'done clip.mp4 3 parts', 'read clip.mp4', 'read clip.mp4']);
    expect(t.waits).toEqual([3000, 3000]);
    expect(t.ready).toEqual([{ id: 'm1', kind: 'video', url: '/api/media/m1/file', description: '', contentType: 'video/mp4', width: 40, height: 30, bytes: 900, durationMs: 12_000 }]);
  });

  it('waits up to an hour for a video, far longer than for an image', async () => {
    const t = setup({ videos: () => true, checkTries: 2, checkVideoTries: 4 });
    t.check('clip.mp4', ['checking', 'checking', 'checking', 'checking', 'ready']);
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    expect(t.ready).toHaveLength(1);
  });

  it('is not taken when this copy of Builtiz takes no videos: said as a type it does not take', async () => {
    const t = setup();
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    expect(t.calls).toEqual([]);
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', canRetry: false, problem: "clip.mp4 isn't an image Builtiz takes. Add a JPEG, PNG, GIF, WebP, AVIF or HEIC." });
  });

  it('over 1 GB is refused before anything is sent; an image keeps its own 25 MB', async () => {
    const t = setup({ videos: () => true });
    t.uploads.add([video('big.mov', 1_000_000_001, 'video/quicktime'), video('ok.mov', 30_000_000, 'video/quicktime'), file('a.jpg', 'image/jpeg', 30_000_000)], 10);
    await settle();
    expect(t.uploads.snapshot().filter((one) => one.state === 'refused').map((one) => one.problem)).toEqual([
      'big.mov is over 1 GB. Make it smaller or shorter and add it again.',
      'a.jpg is over 25 MB. Make it smaller and add it again.',
    ]);
    expect(t.calls).toContain('start video/quicktime 30000000');
  });

  it('a video Builtiz refuses after its check is said in a sentence', async () => {
    const t = setup({ videos: () => true });
    t.check('long.mp4', ['refused'], 'video_too_long');
    t.uploads.add([video('long.mp4')], 10);
    await settle();
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', problem: 'long.mp4 is longer than 10 minutes. Make it shorter and add it again.' });
  });

  it('"Try again" after a lost connection sends only the parts that did not arrive, to the same upload', async () => {
    const t = setup({ videos: () => true });
    t.stopAfter('clip.mp4', 2);
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    // What was sent stays on the tile's count, and the sentence says where it stopped and that the rest is sent.
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', canRetry: true, progress: 0.8, problem: 'clip.mp4 stopped uploading at 80%. Check your connection, then press Try again to send the rest.' });
    t.uploads.retry('k1');
    await settle();
    expect(t.calls).toEqual(['start video/mp4 1000', 'put clip.mp4 in 400+400+200', 'parts m1', 'put clip.mp4 in 200', 'done clip.mp4 3 parts']);
    expect(t.ready.map((one) => one.id)).toEqual(['m1']);
  });

  it('a connection lost mid-upload waits, then sends the rest by itself when the connection is back', async () => {
    const t = setup({ videos: () => true });
    t.stopAfter('clip.mp4', 1, null);
    t.setOnline(false);
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    // Offline, nothing starts; online, it starts and the connection goes after one part.
    t.setOnline(true);
    t.uploads.resume();
    t.setOnline(false);
    await settle();
    expect(t.tiles()).toEqual([['clip.mp4', 'waiting']]);
    expect(t.uploads.snapshot()[0]!.progress).toBe(0.4);
    t.setOnline(true);
    t.uploads.resume();
    await settle();
    expect(t.calls).toEqual(['start video/mp4 1000', 'put clip.mp4 in 400+400+200', 'parts m1', 'put clip.mp4 in 400+200', 'done clip.mp4 3 parts']);
    expect(t.ready.map((one) => one.id)).toEqual(['m1']);
  });

  it('starts again from the first byte only when the open upload is gone, and deletes the old one first', async () => {
    const t = setup({ videos: () => true });
    t.stopAfter('clip.mp4', 2);
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    t.lose('m1');
    t.uploads.retry('k1');
    await settle();
    expect(t.calls).toEqual(['start video/mp4 1000', 'put clip.mp4 in 400+400+200', 'parts m1', 'delete m1', 'start video/mp4 1000', 'put clip.mp4 in 400+400+200', 'done clip.mp4 3 parts']);
    expect(t.ready.map((one) => one.id)).toEqual(['m2']);
  });

  it('a part Builtiz finds missing when the video is said done is sent again alone', async () => {
    const t = setup({ videos: () => true });
    let first = true;
    const t2 = t;
    const done = t2.deps.api.done;
    t2.deps.api.done = async (id, parts) => {
      if (first) {
        first = false;
        t2.forgetPart(id, 2);
        t2.calls.push('done refused');
        throw new Problem(409);
      }
      return done(id, parts);
    };
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', canRetry: true });
    t.uploads.retry('k1');
    await settle();
    expect(t.calls).toEqual(['start video/mp4 1000', 'put clip.mp4 in 400+400+200', 'done refused', 'parts m1', 'put clip.mp4 in 400', 'done clip.mp4 3 parts']);
    expect(t.ready.map((one) => one.id)).toEqual(['m1']);
  });

  it('an image that did not arrive is still sent whole again: it is one request', async () => {
    const t = setup();
    t.failPut('a.jpg', 0);
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', problem: "a.jpg wasn't uploaded. Check your connection, then try again." });
    t.uploads.retry('k1');
    await settle();
    expect(t.calls).toEqual(['start image/jpeg 1000', 'put a.jpg', 'delete m1', 'start image/jpeg 1000', 'put a.jpg', 'done a.jpg']);
  });

  it('too many videos uploading at once is said as videos', async () => {
    const never = async (): Promise<never> => {
      throw new Error('not called');
    };
    const t = setup({ videos: () => true, api: { start: async () => Promise.reject(new Problem(429)), put: never, putParts: never, partsToSend: never, done: never, read: never, remove: async () => undefined } });
    t.uploads.add([video('a.mp4')], 10);
    await settle();
    expect(t.uploads.snapshot()[0]).toMatchObject({ problem: "a.mp4 wasn't uploaded. Builtiz takes 3 videos at a time. Try again in a few minutes." });
  });
});

describe('what counts as an image', () => {
  it('reads the browser\'s type, and the name\'s ending when the browser says none', () => {
    expect(uploadTypeOf(file('a.JPG', ''))).toBe('image/jpeg');
    expect(uploadTypeOf(file('a.heic', ''))).toBe('image/heic');
    expect(uploadTypeOf(file('a.heic', 'image/heic'))).toBe('image/heic');
    expect(uploadTypeOf(file('a.png', 'text/plain'))).toBeNull();
    expect(uploadTypeOf(file('a.bmp', 'image/bmp'))).toBeNull();
    expect(isImageFile(file('a.bmp', 'image/bmp'))).toBe(true);
    expect(isImageFile(file('notes.txt', 'text/plain'))).toBe(false);
  });

  it('takes an MP4, MOV or WebM only when videos are on, by type or by the name\'s ending', () => {
    expect(uploadTypeOf(file('a.mp4', 'video/mp4'))).toBeNull();
    expect(isImageFile(file('a.mp4', 'video/mp4'))).toBe(false);
    expect(uploadTypeOf(file('a.mp4', 'video/mp4'), true)).toBe('video/mp4');
    expect(uploadTypeOf(file('a.MOV', ''), true)).toBe('video/quicktime');
    expect(uploadTypeOf(file('a.m4v', 'video/x-m4v'), true)).toBe('video/mp4');
    expect(uploadTypeOf(file('a.webm', 'video/webm'), true)).toBe('video/webm');
    expect(uploadTypeOf(file('a.avi', 'video/x-msvideo'), true)).toBeNull();
    expect(isImageFile(file('a.avi', 'video/x-msvideo'), true)).toBe(true);
    expect(uploadTypeOf(file('a.mp4', 'text/plain'), true)).toBeNull();
  });

  it('has a sentence for every reason Builtiz refuses a file', () => {
    for (const problem of MEDIA_PROBLEMS) {
      expect(refusedWords('a.jpg', problem)).toMatch(/^.*a\.jpg.*\.$/);
    }
  });
});

describe('files not ready yet', () => {
  it('counts a file waiting, uploading or being checked, never a refused one', () => {
    const upload = (state: Upload['state']): Upload => ({ key: state, name: 'a.jpg', state, progress: 0, problem: null, canRetry: false, preview: null, video: false });
    expect(filesNotReady([upload('waiting'), upload('uploading'), upload('checking'), upload('refused')])).toBe(3);
    expect(filesNotReady([upload('refused')])).toBe(0);
    expect(filesNotReady([])).toBe(0);
  });
});

describe('work that is not wasted', () => {
  const video = (name: string, size = 1000) => file(name, 'video/mp4', size);

  it('a file sent in a thousand steps redraws the strip once per whole percent, not once per step', async () => {
    const t = setup();
    const put: UploadDeps['api']['put'] = async (_url, _file, _type, onProgress) => {
      for (let step = 1; step <= 1000; step += 1) onProgress(step / 1000);
    };
    const uploads = createImageUploads({ ...t.deps, api: { ...t.deps.api, put } }, () => true);
    let drawn = 0;
    uploads.subscribe(() => (drawn += 1));
    uploads.add([file('a.jpg')], 10);
    await settle();
    expect(drawn).toBeGreaterThan(100);
    expect(drawn).toBeLessThan(120);
  });

  it('a video still getting ready after a minute is asked about every 10 seconds, not every 3', async () => {
    const t = setup({ videos: () => true });
    t.check('clip.mp4', [...Array.from({ length: 23 }, () => 'checking' as const), 'ready']);
    t.uploads.add([video('clip.mp4')], 10);
    await settle();
    await settle();
    expect(t.ready).toHaveLength(1);
    expect(t.waits).toEqual([...Array.from({ length: 20 }, () => 3000), 10_000, 10_000, 10_000]);
  });

  it('a tab nobody is looking at asks far less often', async () => {
    const t = setup({ videos: () => true, visible: () => false });
    t.check('a.jpg', ['checking', 'checking', 'ready']);
    t.check('clip.mp4', ['checking', 'checking', 'ready']);
    t.uploads.add([file('a.jpg'), video('clip.mp4')], 10);
    await settle();
    expect(t.ready).toHaveLength(2);
    expect([...t.waits].sort((a, b) => a - b)).toEqual([5000, 5000, 30_000, 30_000]);
  });

  it('still gives up on a file that never gets ready after the same time as before', async () => {
    const t = setup({ checkTries: 3, visible: () => false });
    t.check('a.jpg', Array.from({ length: 20 }, () => 'checking' as const));
    t.uploads.add([file('a.jpg')], 10);
    await settle();
    // 3 tries of 700 ms is 2.1 seconds: one wait of 5 seconds uses it.
    expect(t.waits).toEqual([5000]);
    expect(t.uploads.snapshot()[0]).toMatchObject({ state: 'refused', canRetry: true });
  });
});

describe('what a tile says', () => {
  const tile = (state: Upload['state']): Upload => ({ key: 'k', name: 'a.jpg', state, progress: 0, problem: null, canRetry: false, preview: null, video: false });

  it('says waiting for a file whose turn has not come, never uploading', () => {
    expect(tileSaid(tile('waiting'))).toBe('a.jpg, waiting to upload');
    expect(tileSaid(tile('uploading'))).toBe('a.jpg, uploading');
    expect(tileSaid(tile('checking'))).toBe('a.jpg, getting it ready');
  });
});
