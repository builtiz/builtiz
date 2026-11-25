'use client';

import { createElement } from 'react';
import { toast } from 'sonner';
import { MessageCard } from '../components/message-card';
import { messageMs, readsAtOnce, replacedIds, spokenWords, toneOf, type Tone } from './toast-time';

export type { Tone } from './toast-time';

export interface SayOptions {
  /** done, worked, news, first (do this first), failed. Unnamed: done with Undo, news without. */
  tone?: Tone;
  /** Puts the change back. Shown as a bordered "Undo"; Command or Control with Z presses it too. */
  undo?: () => void;
  /** The message stays after Undo is pressed, until the caller says what came of it (an Undo that may get no answer). */
  undoWaits?: boolean;
  /** One other way on ("Try again", "Write another"). */
  action?: { label: string; onClick: () => void };
  /** The same id says a message again in its place instead of a new one. */
  id?: string | number;
  /** A time promised elsewhere, such as a post's 30-second Undo (UNDO_SECONDS). Never shortens the tone's own time. */
  duration?: number;
  /** The message went: closed, replaced or taken away. */
  onDismiss?: () => void;
  /** The message's time ran out. */
  onAutoClose?: () => void;
}

/** The ids of the two places a screen reader hears messages: when free, and at once (components/ui/sonner.tsx). */
export const POLITE_REGION = 'messages-polite';
export const ALERT_REGION = 'messages-alert';

let said = 0;
/** How long each message on screen stays, by id: a message that stays until closed is never replaced by another. */
const shownMs = new Map<string | number, number>();
/** The Undo of the message showing now, for Command or Control with Z. */
let showingUndo: { id: string | number; undo: () => void } | null = null;

/** The Undo of the message on screen now, or null. */
export function undoShowing(): (() => void) | null {
  return showingUndo?.undo ?? null;
}

function announce(words: string, atOnce: boolean): void {
  const region = document.getElementById(atOnce ? ALERT_REGION : POLITE_REGION);
  if (!region) return;
  // Emptied first, so the same words said twice are heard twice.
  region.textContent = '';
  setTimeout(() => {
    region.textContent = words;
  }, 60);
}

/**
 * Every message in the app (docs/design-system.md, Messages). One shows at a time: a new one takes the place of the
 * one before, except one that stays until it is closed (replacedIds in lib/toast-time.ts). Its tone sets its look, how long it stays (lib/toast-time.ts) and whether it is read at once.
 */
export function say(words: string, options: SayOptions = {}): void {
  const tone = toneOf(options.tone, options.undo !== undefined);
  const stamp = ++said;
  const id = options.id ?? `message-${stamp}`;
  const ms = messageMs(words, tone, { button: options.undo !== undefined || options.action !== undefined, asked: options.duration });
  const onScreen = new Set(toast.getToasts().map((shown) => shown.id));
  for (const key of shownMs.keys()) if (!onScreen.has(key)) shownMs.delete(key);
  for (const other of replacedIds([...onScreen].map((key) => ({ id: key, ms: shownMs.get(key) ?? 0 })), id)) toast.dismiss(other);
  shownMs.set(id, ms);

  // A press on Undo or the other button, or the time running out, is not a close: onDismiss is for Hide and for
  // being replaced or taken away (as sonner did before).
  let settled = false;
  const gone = () => {
    shownMs.delete(id);
    if (showingUndo?.id === id) showingUndo = null;
  };
  const undo = options.undo
    ? () => {
        if (!options.undoWaits) {
          settled = true;
          toast.dismiss(id);
        }
        options.undo?.();
      }
    : undefined;
  showingUndo = undo ? { id, undo } : null;

  toast.custom(
    (toastId) =>
      createElement(MessageCard, {
        words,
        tone,
        ms,
        stamp,
        undo,
        action: options.action
          ? {
              label: options.action.label,
              onClick: () => {
                settled = true;
                toast.dismiss(toastId);
                options.action?.onClick();
              },
            }
          : undefined,
        onHide: () => toast.dismiss(toastId),
        onTimeUp: () => {
          settled = true;
          gone();
          options.onAutoClose?.();
          toast.dismiss(toastId);
        },
      }),
    {
      id,
      // The card keeps its own clock (it also stops for the keyboard).
      duration: Number.POSITIVE_INFINITY,
      unstyled: true,
      onDismiss: () => {
        gone();
        if (!settled) options.onDismiss?.();
      },
    },
  );
  announce(spokenWords(words, undo !== undefined), readsAtOnce(tone));
  // The keyboard was on a message now behind this one (a kept failure's Hide): it moves to this one, not the page.
  const wasOnMessage = document.activeElement?.closest('[data-sonner-toast]') ?? null;
  if (wasOnMessage)
    requestAnimationFrame(() => {
      const front = document.querySelector<HTMLElement>('[data-sonner-toast][data-front="true"]');
      // Its last button (Hide), never Undo, so a held Enter undoes nothing.
      if (front && front !== wasOnMessage) [...front.querySelectorAll<HTMLElement>('button')].at(-1)?.focus();
    });
  window.dispatchEvent(new Event('builtiz:message'));
}

/**
 * Takes away every message that has a time (and its Undo), keeping those that stay until closed. Called when a press
 * makes what they offer stale: after Schedule, an earlier "Unscheduled … Undo" would bring back a post now replaced.
 */
export function clearTimedMessages(): void {
  for (const shown of toast.getToasts()) if ((shownMs.get(shown.id) ?? 0) !== Number.POSITIVE_INFINITY) toast.dismiss(shown.id);
}

/** A failure (`say` with the tone `failed`): rose, read at once, and it stays until it is closed. */
export function failureToast(words: string): void {
  // The same failure twice is one message, not two to close; said again, it comes to the front.
  const id = `failed:${words}`;
  toast.dismiss(id);
  say(words, { tone: 'failed', id });
}
