'use client';

import { createContext, useContext } from 'react';
import type { WriteList } from '../lib/calendar-address';

/**
 * Write's list, folded beside an open draft (lib/draft-list.ts `listFolds`): the draft's header shows a "Drafts 3"
 * button that opens the list over the draft. Given by WriteFrame; the Calendar's panel has none.
 */
export interface WriteFold {
  /** How many items a list holds, once known. */
  countOf: (list: WriteList) => number | null;
  /** Opens the list over the open draft, on this list. The draft stays open behind it. */
  open: (list: WriteList) => void;
}

export const WriteFoldContext = createContext<WriteFold | null>(null);

export const useWriteFold = () => useContext(WriteFoldContext);
