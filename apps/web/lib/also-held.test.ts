import { describe, expect, it } from 'vitest';
import { createAlsoHeld, type AlsoHeldPost } from './also-held';

const held = (id: string, publishAt = '2026-12-20T17:00:00.000Z'): AlsoHeldPost => ({ id, draftId: `d-${id}`, publishAt, state: 'on_hold', problem: 'needs_plan', network: 'x', planUntil: '2027-01-14T17:30:00.000Z' });
const waiting = (id: string, publishAt = '2026-12-20T17:00:00.000Z'): AlsoHeldPost => ({ ...held(id, publishAt), state: 'scheduled', problem: null });

function screen() {
  const log: string[] = [];
  let open = false;
  const tracker = createAlsoHeld({
    show: (posts) => {
      open = true;
      log.push(`show ${posts.map((post) => post.id).join(',')}`);
    },
    close: () => {
      open = false;
      log.push('close');
    },
    showing: () => open,
  });
  return { log, tracker, hide: () => { open = false; } };
}

describe('the "now on hold" message stays true', () => {
  it('names the posts a change left on hold for the plan, and says nothing for a post sent back to waiting', () => {
    const { log, tracker } = screen();
    tracker.named([waiting('a')]);
    expect(log).toEqual([]);
    tracker.named([held('a'), waiting('b')]);
    expect(log).toEqual(['show a']);
  });

  it('closes when the person moves that very post, though it is still on hold at its new time', () => {
    const { log, tracker } = screen();
    tracker.named([held('a')]);
    tracker.seen([held('a', '2026-12-21T17:00:00.000Z')]);
    expect(log).toEqual(['show a', 'close']);
  });

  it('closes when the post is moved to drafts, or seen waiting again', () => {
    const one = screen();
    one.tracker.named([held('a')]);
    one.tracker.gone('a');
    expect(one.log).toEqual(['show a', 'close']);
    const two = screen();
    two.tracker.named([held('a')]);
    two.tracker.seen([waiting('a')]);
    expect(two.log).toEqual(['show a', 'close']);
  });

  it('stays for the posts still held when one of several is released, and closes with the last', () => {
    const { log, tracker } = screen();
    tracker.named([held('a'), held('b')]);
    tracker.named([waiting('a')]);
    expect(log).toEqual(['show a,b', 'show b']);
    tracker.named([waiting('b')]);
    expect(log).toEqual(['show a,b', 'show b', 'close']);
  });

  it('keeps the posts held before when a later change holds another', () => {
    const { log, tracker } = screen();
    tracker.named([held('a')]);
    tracker.named([held('b')]);
    expect(log).toEqual(['show a', 'show a,b']);
  });

  it('a row seen unchanged, or a post it never named, changes nothing', () => {
    const { log, tracker } = screen();
    tracker.named([held('a')]);
    tracker.seen([held('a'), waiting('z')]);
    tracker.gone('z');
    expect(log).toEqual(['show a']);
  });

  it('the same moment written another way is the same time', () => {
    const { log, tracker } = screen();
    tracker.named([held('a', '2026-12-20T17:00:00.000Z')]);
    tracker.seen([held('a', '2026-12-20T17:00:00Z')]);
    expect(log).toEqual(['show a']);
  });

  it('forgets and closes when another account is next, so its message never names the last one\'s posts', () => {
    const { log, tracker } = screen();
    tracker.named([held('a')]);
    tracker.reset();
    tracker.named([held('b')]);
    expect(log).toEqual(['show a', 'close', 'show b']);
  });

  it('once the person closed it, it is not opened again for posts they were told about', () => {
    const { log, tracker, hide } = screen();
    tracker.named([held('a'), held('b')]);
    hide();
    tracker.seen([waiting('a')]);
    expect(log).toEqual(['show a,b']);
    // A later change names only its own post.
    tracker.named([held('c')]);
    expect(log).toEqual(['show a,b', 'show c']);
  });
});
