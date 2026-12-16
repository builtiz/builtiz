import type { AttachedMedia, Media } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { createImageUploads, type PickedFile, type UploadDeps } from './image-uploads';
import { addedAway, alsoStopsUploads, backWithoutFiles, signOutStops, signOutUploading, createUploadKeeper, postFullAway, notFinishedAway, notSavedAway, outcomeOf, stillUploadingAway, takeInto, type DraftWork } from './upload-keeper';

/**
 * Leaving the composer while a file uploads must lose nothing: the upload goes on, the file joins the draft it was
 * added to, and the person is told. A draft opened again shows the upload again.
 */

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await tick();
};
const file = (name: string): PickedFile => ({ name, type: 'image/jpeg', size: 1000 });

function world() {
  const calls: string[] = [];
  const said: string[] = [];
  const held = new Map<string, () => void>();
  const failing = new Set<string>();
  const refusedByCheck = new Set<string>();
  const names = new Map<string, string>();
  let nextId = 1;
  let nextKey = 1;
  const media = (id: string, state: Media['state']): Media => ({ id, kind: 'image', state, problem: state === 'refused' ? 'not_an_image' : null, url: state === 'ready' ? `/api/media/${id}/file` : null, contentType: state === 'ready' ? 'image/jpeg' : null, width: 40, height: 30, bytes: 900 });
  const deps: UploadDeps = {
    api: {
      start: async () => ({ media: media(`m${nextId}`, 'uploading'), uploadUrl: `https://storage.test/m${nextId++}`, contentType: 'image/jpeg', expiresAt: '2026-12-13T00:00:00.000Z' }),
      async put(uploadUrl, picked) {
        names.set(uploadUrl.split('/').pop()!, picked.name);
        if (failing.has(picked.name)) throw new Error('no answer');
        if (held.has(picked.name)) await new Promise<void>((resolve) => held.set(picked.name, resolve));
      },
      putParts: async () => undefined,
      partsToSend: async () => [],
      done: async (id) => media(id, refusedByCheck.has(names.get(id)!) ? 'refused' : 'ready'),
      read: async (id) => media(id, 'ready'),
      async remove(id) {
        calls.push(`delete ${id}`);
      },
    },
    statusOf: () => null,
    wait: () => tick().then(() => undefined),
    online: () => true,
    newKey: () => `k${nextKey++}`,
    preview: () => null,
    release: () => undefined,
  };
  const keeper = createUploadKeeper<PickedFile>({ say: (words) => said.push(words) });
  /** A draft's saver, as much as the keeper uses of it. */
  const work = (id: string | null, owner = 'ada'): DraftWork & { media: AttachedMedia[]; flushed: number; answer: boolean | 'later' | 'full' | null; ends: 'saved' | 'not_saved' | 'gone'; gone: boolean; ready(): void } => {
    const one = {
      key: {},
      owner,
      media: [] as AttachedMedia[],
      flushed: 0,
      answer: null as boolean | 'later' | 'full' | null,
      gone: false,
      watchers: new Set<() => void>(),
      deleted: () => one.gone,
      watch(run: () => void) {
        one.watchers.add(run);
        return () => void one.watchers.delete(run);
      },
      ready() {
        for (const run of [...one.watchers]) run();
      },
      draftId: () => id,
      take(image: AttachedMedia) {
        if (one.answer !== null) return one.answer;
        one.media.push(image);
        return true;
      },
      ends: 'saved' as 'saved' | 'not_saved' | 'gone',
      async flush() {
        one.flushed += 1;
      },
      outcome: () => one.ends,
    };
    return one;
  };
  const open = (draft: DraftWork, added: string[] = []) => keeper.open(draft, (onReady) => createImageUploads(deps, onReady), (_image, upload) => added.push(upload.name));
  return {
    keeper,
    work,
    open,
    said,
    calls,
    failing,
    refusedByCheck,
    hold: (name: string) => held.set(name, () => undefined),
    release: (name: string) => held.get(name)?.(),
  };
}

describe('leaving the composer while a file uploads', () => {
  it('the upload goes on, the file joins the draft and is saved at once, and the person is told both times', async () => {
    const t = world();
    const draft = t.work('d1');
    const added: string[] = [];
    const uploads = t.open(draft, added);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    expect(t.said).toEqual([stillUploadingAway(1)]);
    expect(t.keeper.notReady()).toBe(1);
    t.release('a.jpg');
    await settle();
    expect(draft.media.map((image) => image.id)).toEqual(['m1']);
    expect(draft.flushed).toBe(1);
    expect(t.said).toEqual([stillUploadingAway(1), addedAway('a.jpg')]);
    // The screen that left is told nothing more, and no file was deleted.
    expect(added).toEqual([]);
    expect(t.calls).toEqual([]);
    expect(t.keeper.notReady()).toBe(0);
  });

  it('with nothing uploading, leaving says nothing and keeps nothing', async () => {
    const t = world();
    const draft = t.work('d1');
    t.open(draft);
    t.keeper.leave(draft);
    expect(t.said).toEqual([]);
    expect(t.keeper.notReady()).toBe(0);
  });

  it('the draft opened again shows the upload again, and the file joins the screen that is open', async () => {
    const t = world();
    const first = t.work('d1');
    const uploads = t.open(first);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(first);
    const again = t.work('d1');
    const added: string[] = [];
    const adopted = t.open(again, added);
    expect(adopted).toBe(uploads);
    expect(adopted.snapshot().map((upload) => upload.name)).toEqual(['a.jpg']);
    t.release('a.jpg');
    await settle();
    // Only the saver on screen is written to: two savers never write one draft.
    expect(first.media).toEqual([]);
    expect(again.media.map((image) => image.id)).toEqual(['m1']);
    expect(added).toEqual(['a.jpg']);
    expect(t.said).toEqual([stillUploadingAway(1)]);
  });

  it('another draft, or another account, never gets the upload', async () => {
    const t = world();
    const first = t.work('d1');
    const uploads = t.open(first);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(first);
    expect(t.open(t.work('d2'))).not.toBe(uploads);
    expect(t.open(t.work('d1', 'grace'))).not.toBe(uploads);
    expect(t.open(t.work(null))).not.toBe(uploads);
  });

  it('a file that joins while the draft opened again is still loading waits for it, and is not deleted', async () => {
    const t = world();
    const first = t.work('d1');
    const uploads = t.open(first);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(first);
    const again = t.work('d1');
    again.answer = 'later';
    t.open(again);
    t.release('a.jpg');
    await settle();
    expect(t.calls).toEqual([]);
    again.answer = null;
    uploads.resume();
    await settle();
    expect(again.media.map((image) => image.id)).toEqual(['m1']);
  });

  it('a file the check refuses while away is said once, and nothing is kept', async () => {
    const t = world();
    const draft = t.work('d1');
    const uploads = t.open(draft);
    t.hold('a.jpg');
    t.refusedByCheck.add('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    t.release('a.jpg');
    await settle();
    expect(t.said).toHaveLength(2);
    expect(t.said[1]).toMatch(/^a\.jpg was not added\. /);
    expect(t.keeper.notReady()).toBe(0);
    expect(t.open(t.work('d1'))).not.toBe(uploads);
  });

  it('a file whose sending stopped while away stays with its draft, so Try again is there when it opens', async () => {
    const t = world();
    const draft = t.work('d1');
    const uploads = t.open(draft);
    t.hold('a.jpg');
    t.hold('b.jpg');
    t.failing.add('b.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    uploads.add([file('b.jpg')], 10);
    await settle();
    expect(t.said).toEqual([stillUploadingAway(1), notFinishedAway('b.jpg')]);
    const adopted = t.open(t.work('d1'));
    expect(adopted).toBe(uploads);
    expect(adopted.snapshot().find((upload) => upload.name === 'b.jpg')).toMatchObject({ state: 'refused', canRetry: true });
  });

  it('signing out stops every upload and deletes what was sent', async () => {
    const t = world();
    const draft = t.work('d1');
    const uploads = t.open(draft);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    t.keeper.stopAll();
    t.release('a.jpg');
    await settle();
    expect(draft.media).toEqual([]);
    expect(t.calls).toEqual(['delete m1']);
    expect(t.keeper.notReady()).toBe(0);
  });
});

describe('edges while away', () => {
  it('a draft deleted while its file uploads: nothing is promised, the upload ends and its file is deleted', async () => {
    const t = world();
    const draft = t.work('d1');
    const uploads = t.open(draft);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    draft.gone = true;
    t.keeper.leave(draft);
    expect(t.said).toEqual([]);
    expect(t.keeper.notReady()).toBe(0);
    t.release('a.jpg');
    await settle();
    expect(draft.media).toEqual([]);
    expect(t.calls).toEqual(['delete m1']);
  });

  it('a draft deleted from a list while its screen is closed: its uploads end at once and stop counting', async () => {
    // Review of T6: only a delete through the composer ended them; one from Drafts left them running, so sign-out
    // and closing the tab still asked about a file that could never join.
    const t = world();
    const draft = t.work('d1');
    const other = t.work('d2');
    t.hold('a.jpg');
    t.hold('c.jpg');
    t.open(draft).add([file('a.jpg')], 10);
    t.open(other).add([file('c.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    t.keeper.leave(other);
    t.said.length = 0;
    expect(t.keeper.forget('d1')).toBe(1);
    expect(t.keeper.notReadyFor('d1')).toBe(0);
    expect(t.keeper.notReady()).toBe(1);
    t.release('a.jpg');
    await settle();
    expect(draft.media).toEqual([]);
    expect(t.said).toEqual([]);
  });

  it('counts the files still on their way to one draft, so a delete knows what it ends', async () => {
    const t = world();
    const one = t.work('d1');
    const other = t.work('d2');
    t.hold('a.jpg');
    t.hold('b.jpg');
    t.hold('c.jpg');
    t.open(one).add([file('a.jpg'), file('b.jpg')], 10);
    t.open(other).add([file('c.jpg')], 10);
    await settle();
    expect(t.keeper.notReadyFor('d1')).toBe(2);
    expect(t.keeper.notReadyFor('d2')).toBe(1);
    expect(t.keeper.notReadyFor('d3')).toBe(0);
  });

  it('a deleted draft brought back by Undo says the files it lost, and says nothing when it lost none', () => {
    // #207: Undo brought the draft back without the file that was uploading, and nothing said so.
    expect(backWithoutFiles(1)).toBe("Your draft is back, but the file that was still uploading isn't. Add it again.");
    expect(backWithoutFiles(2)).toBe("Your draft is back, but the 2 files that were still uploading aren't. Add them again.");
    expect(backWithoutFiles(0)).toBeNull();
  });

  it('signing out while files upload asks with the count, and says it cannot be undone (docs/ui-copy.md, Confirmation)', () => {
    expect(signOutUploading(1)).toBe('Sign out and stop uploading 1 file?');
    expect(signOutUploading(3)).toBe('Sign out and stop uploading 3 files?');
    expect(signOutStops(1)).toBe("Signing out stops it, and it isn't added to your draft. You can't undo this.");
    expect(signOutStops(3)).toBe("Signing out stops them, and they aren't added to your drafts. You can't undo this.");
    expect(alsoStopsUploads(1)).toBe('Signing out also stops 1 file that is still uploading.');
  });

  it('a post that filled up meanwhile says the file was not added, never nothing', async () => {
    const t = world();
    const draft = t.work('d1');
    const uploads = t.open(draft);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    draft.answer = 'full';
    t.release('a.jpg');
    await settle();
    expect(t.said).toEqual([stillUploadingAway(1), postFullAway('a.jpg')]);
    expect(t.calls).toEqual(['delete m1']);
  });

  it('a file ready while its draft is still loading counts as under way, and joins by itself once the draft is there', async () => {
    const t = world();
    const first = t.work('d1');
    const uploads = t.open(first);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(first);
    const again = t.work('d1');
    again.answer = 'later';
    t.open(again);
    t.release('a.jpg');
    await settle();
    // Not on the strip, not on the draft: still a file that closing the tab would lose.
    expect(t.keeper.notReady()).toBe(1);
    t.keeper.leave(again);
    expect(t.said.at(-1)).toBe(stillUploadingAway(1));
    again.answer = null;
    again.ready();
    await settle();
    expect(again.media.map((image) => image.id)).toEqual(['m1']);
    expect(t.keeper.notReady()).toBe(0);
    expect(t.calls).toEqual([]);
  });

  it('a new draft that was never saved cannot be opened again: a stopped file says so and is let go', async () => {
    const t = world();
    const draft = t.work(null);
    const uploads = t.open(draft);
    t.hold('a.jpg');
    t.failing.add('b.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    uploads.add([file('b.jpg')], 10);
    await settle();
    expect(t.said[1]).toMatch(/^b\.jpg was not added\. /);
    expect(uploads.snapshot().map((upload) => upload.name)).toEqual(['a.jpg']);
  });
});

describe('what is said once the draft was sent', () => {
  const away = async (ends: 'saved' | 'not_saved' | 'gone') => {
    const t = world();
    const draft = t.work('d1');
    draft.ends = ends;
    const uploads = t.open(draft);
    t.hold('a.jpg');
    uploads.add([file('a.jpg')], 10);
    await settle();
    t.keeper.leave(draft);
    t.release('a.jpg');
    await settle();
    return t.said.slice(1);
  };

  it('says the file was added only after the draft holds it', async () => {
    expect(await away('saved')).toEqual([addedAway('a.jpg')]);
  });

  it('says so when the draft could not be saved, and never that the file was added', async () => {
    expect(await away('not_saved')).toEqual([notSavedAway('a.jpg')]);
  });

  it('says nothing for a draft the person deleted meanwhile', async () => {
    expect(await away('gone')).toEqual([]);
  });
});

describe('the words', () => {
  it('are whole sentences for one file and for several', () => {
    expect(stillUploadingAway(1)).toBe('1 file is still uploading. Builtiz adds it to your draft when it is ready.');
    expect(stillUploadingAway(3)).toBe('3 files are still uploading. Builtiz adds them to your draft when they are ready.');
    expect(addedAway('a.jpg')).toBe('a.jpg was added to your draft.');
    expect(postFullAway('a.jpg')).toBe('a.jpg was not added. Your post already holds 10 files.');
    expect(notFinishedAway('a.jpg')).toBe('a.jpg did not finish uploading. Open its draft and press Try again.');
    expect(notSavedAway('a.jpg')).toBe("a.jpg is ready, but Builtiz couldn't save your draft. Open the draft to check it.");
  });
});

describe('a file handed to a draft', () => {
  const image: AttachedMedia = { id: 'm1', kind: 'image', url: '/api/media/m1/file', contentType: 'image/jpeg', width: 4, height: 3, description: '' } as AttachedMedia;
  const saver = (phase: string, media: AttachedMedia[] = [], saveState = 'saved') => {
    const changes: AttachedMedia[][] = [];
    return { changes, gone: false, deleted() { return this.gone; }, snapshot: () => ({ phase, media, saveState }) as never, change: (next: { media?: readonly AttachedMedia[] }) => void changes.push([...(next.media ?? [])]) };
  };

  it('is refused by a draft the person deleted, so the file is deleted too', () => {
    const one = saver('ready');
    one.gone = true;
    expect(takeInto(one, () => true, 10)(image)).toBe(false);
    expect(one.changes).toEqual([]);
  });

  it('counts as on the draft only once the draft is saved with it', () => {
    expect(outcomeOf(saver('ready', [image], 'saved'), 'm1')).toBe('saved');
    expect(outcomeOf(saver('ready', [image], 'failed'), 'm1')).toBe('not_saved');
    expect(outcomeOf(saver('ready', [image], 'changed_elsewhere'), 'm1')).toBe('not_saved');
    expect(outcomeOf(saver('ready', [], 'saved'), 'm1')).toBe('not_saved');
    expect(outcomeOf(saver('ready', [image], 'gone'), 'm1')).toBe('gone');
    const deleted = saver('ready', [image], 'saved');
    deleted.gone = true;
    expect(outcomeOf(deleted, 'm1')).toBe('gone');
  });

  it('joins a draft that is ready, once', () => {
    const one = saver('ready');
    expect(takeInto(one, () => true, 10)(image)).toBe(true);
    expect(one.changes).toEqual([[image]]);
    const has = saver('ready', [image]);
    expect(takeInto(has, () => true, 10)(image)).toBe(true);
    expect(has.changes).toEqual([]);
  });

  it('waits for a draft still loading, and is refused by a full draft, a draft that is gone, and another account', () => {
    expect(takeInto(saver('loading'), () => true, 10)(image)).toBe('later');
    expect(takeInto(saver('load_failed'), () => true, 10)(image)).toBe('later');
    expect(takeInto(saver('ready', [{ ...image, id: 'm0' }]), () => true, 1)(image)).toBe('full');
    expect(takeInto(saver('missing'), () => true, 10)(image)).toBe(false);
    expect(takeInto(saver('ready', [], 'gone'), () => true, 10)(image)).toBe(false);
    const other = saver('ready');
    expect(takeInto(other, () => false, 10)(image)).toBe(false);
    expect(other.changes).toEqual([]);
  });
});
