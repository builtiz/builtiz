'use client';

import type { PostSummary } from '@builtiz/contracts';
import { createContext, useContext } from 'react';

/** What a card's "…" menu can do, and the addresses that open a post or a new post in the panel over the Calendar. Given by the Calendar screen. */
export interface CalendarActions {
  /** The address that opens a post or a draft in the panel, by its draft. */
  postHref(draftId: string): string;
  /** The address that opens a new post in the panel, at a time or at the next open time. */
  newHref(at: number | null): string;
  /** Change time for a card: every account of its block (one post as people see it). */
  changeTime(rows: PostSummary[]): void;
  /** Move to drafts for the whole post. `next`: where the keyboard goes once the card is gone (the next item of its day). */
  moveToDrafts(post: PostSummary, next: HTMLElement | null): void;
}

export const CalendarActionsContext = createContext<CalendarActions>({ postHref: (id) => `/drafts/${id}`, newHref: () => '/drafts/new', changeTime: () => undefined, moveToDrafts: () => undefined });

export const useCalendarActions = () => useContext(CalendarActionsContext);
