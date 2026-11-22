'use client';

import type { PostSummary } from '@builtiz/contracts';
import { createContext, useContext } from 'react';

/** What a card's "…" menu can do, and where an opened post goes back to. Given by the Calendar screen. */
export interface CalendarActions {
  /** The Calendar address a post opened from here goes back to. */
  back: string;
  changeTime(post: PostSummary): void;
  moveToDrafts(post: PostSummary): void;
}

export const CalendarActionsContext = createContext<CalendarActions>({ back: '/calendar', changeTime: () => undefined, moveToDrafts: () => undefined });

export const useCalendarActions = () => useContext(CalendarActionsContext);
