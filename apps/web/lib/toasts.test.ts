import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps, ReactElement } from 'react';
import type { MessageCard } from '../components/message-card';
import { expireMessageUndo, say, undoShowing } from './toasts';

type Card = ComponentProps<typeof MessageCard>;
type Toast = { id: string | number; card: ReactElement<Card>; onDismiss: () => void };
const m = vi.hoisted(() => {
  const showing = new Map<string | number, Toast>();
  const custom = vi.fn((render: (id: Toast['id']) => Toast['card'], opts: { id: Toast['id']; onDismiss: () => void }) => {
    showing.set(opts.id, { id: opts.id, card: render(opts.id), onDismiss: opts.onDismiss });
  });
  const dismiss = vi.fn((id: Toast['id']) => {
    const old = showing.get(id);
    showing.delete(id);
    old?.onDismiss();
  });
  return { showing, custom, dismiss };
});
vi.mock('sonner', () => ({ toast: { custom: m.custom, dismiss: m.dismiss, getToasts: () => [...m.showing.values()] } }));
vi.mock('../components/message-card', () => ({ MessageCard: () => null }));

const NOW = Date.parse('2026-11-24T19:00:00Z');
const words = 'Posting on Bluesky in 1 second. X is full today.';
const afterWords = 'Checking whether it posted. X is full today.';

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubGlobal('document', { getElementById: () => null, activeElement: null });
  vi.stubGlobal('window', { dispatchEvent: vi.fn() });
  m.custom.mockClear();
  m.dismiss.mockClear();
});
afterEach(() => {
  for (const id of [...m.showing.keys()]) m.dismiss(id);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('messages with a saved Undo deadline', () => {
  it('updates the mounted card in place and keeps guidance and Write another through the reading time', async () => {
    const undo = vi.fn();
    const another = vi.fn();
    const expired = vi.fn();
    say(words, { id: 'post', tone: 'done', duration: 100, undo,
      undoExpiry: { at: NOW + 100, words: afterWords, onExpire: expired },
      action: { label: 'Write another', onClick: another } });
    const card = m.showing.get('post')!.card.props;
    expect(card.ms).toBe(10_000);
    expect(card.undoExpiry?.getSnapshot()).toBe(false);
    expect(undoShowing()).toBeDefined();

    // A mounted card (including one with a paused reading timer) gets the update without a replacement.
    const changed = vi.fn();
    const stop = card.undoExpiry?.subscribe(changed);
    await vi.advanceTimersByTimeAsync(100);
    expect(card.undoExpiry?.words).toBe(afterWords);
    expect(card.undoExpiry?.getSnapshot()).toBe(true);
    expect(changed).toHaveBeenCalledOnce();
    expect(expired).toHaveBeenCalledOnce();
    expect(undoShowing()).toBeNull();
    expect(m.custom).toHaveBeenCalledOnce();
    expect(m.dismiss).not.toHaveBeenCalled();
    expect(m.showing.get('post')?.card.props.stamp).toBe(card.stamp);
    card.undo?.();
    expect(undo).not.toHaveBeenCalled();
    card.action?.onClick();
    expect(another).toHaveBeenCalledOnce();
    expect(m.dismiss).toHaveBeenCalledWith('post');
    stop?.();
  });

  it('expires the keyboard binding even before a delayed timer is run', () => {
    const undo = vi.fn();
    say(words, { id: 'post', undo, undoExpiry: { at: NOW + 100, words: afterWords } });
    const captured = undoShowing();
    vi.setSystemTime(NOW + 100);
    expect(undoShowing()).toBeNull();
    captured?.();
    expect(undo).not.toHaveBeenCalled();
    expect(m.dismiss).not.toHaveBeenCalled();
  });

  it('leaves a newer message with the same id alone when an older deadline or onDismiss arrives', async () => {
    const oldExpired = vi.fn();
    say(words, { id: 'post', undo: vi.fn(), undoExpiry: { at: NOW + 100, words: afterWords, onExpire: oldExpired } });
    const old = m.showing.get('post')!;
    const newerUndo = vi.fn();
    say('A newer message.', { id: 'post', undo: newerUndo });
    const newer = m.showing.get('post')!;
    await vi.advanceTimersByTimeAsync(100);
    old.onDismiss();
    expect(oldExpired).toHaveBeenCalledOnce();
    expect(m.showing.get('post')).toBe(newer);
    expect(m.custom).toHaveBeenCalledTimes(2);
    expect(m.dismiss).not.toHaveBeenCalled();
    undoShowing()?.();
    expect(newerUndo).toHaveBeenCalledOnce();
  });

  it('clears a dismissed message without reinstating it at its deadline', async () => {
    const expired = vi.fn();
    say(words, { id: 'post', undo: vi.fn(), undoExpiry: { at: NOW + 100, words: afterWords, onExpire: expired } });
    m.dismiss('post');
    await vi.advanceTimersByTimeAsync(100);
    expect(m.custom).toHaveBeenCalledOnce();
    expect(m.showing.has('post')).toBe(false);
    expect(undoShowing()).toBeNull();
    expect(expired).toHaveBeenCalledOnce();
  });

  it('can end the offer as soon as a worker result is observed, without closing the message', async () => {
    say(words, { id: 'post', undo: vi.fn(), undoExpiry: { at: NOW + 100, words: afterWords } });
    const card = m.showing.get('post')!.card.props;
    expireMessageUndo('post');
    expect(card.undoExpiry?.getSnapshot()).toBe(true);
    expect(undoShowing()).toBeNull();
    expect(m.dismiss).not.toHaveBeenCalled();
    expect(m.custom).toHaveBeenCalledOnce();
  });
});
