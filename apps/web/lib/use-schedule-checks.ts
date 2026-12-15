'use client';

import type { PlaceCheck } from '@builtiz/contracts';
import { useEffect, useState } from 'react';
import { checkPlaces } from './drafts-api';
import { checkKey } from './schedule-checks';

/** How long typing must stop before the API is asked again. */
const ASK_AFTER_MS = 700;

/**
 * Asks the API, once typing has stopped, whether each chosen account of a network that counts its posts (X) can
 * take this post (lib/schedule-checks.ts says which). Answers what it last heard, by account. After a change of
 * the accounts or the day it answers nothing until the new answer, so an answer about another day never leaves an
 * account out; while only the words change it keeps the last answer, so the rail does not flicker as one types. A failed ask answers nothing: Schedule asks again itself, and says so if one is past
 * its limit.
 */
export function useScheduleChecks(input: { draftId: string | null; places: ReadonlyArray<{ socialAccountId: string; text: string; imageCount?: number }>; publishAt: number; owner: string | null }): { answers: ReadonlyMap<string, PlaceCheck>; exactAt: number | null } {
  const [heard, setHeard] = useState<{ scope: string; key: string; at: number; answers: ReadonlyMap<string, PlaceCheck> } | null>(null);
  const key = checkKey(input.draftId, input.places, input.publishAt);
  const scope = checkKey(input.draftId, input.places.map((place) => ({ socialAccountId: place.socialAccountId, text: '' })), input.publishAt);
  useEffect(() => {
    if (!key || !input.draftId) return;
    let stale = false;
    const timer = setTimeout(() => {
      checkPlaces(input.draftId!, input.places, new Date(input.publishAt), input.owner).then(
        (answer) => {
          if (!stale) setHeard({ scope: scope!, key, at: input.publishAt, answers: new Map(answer.places.map((place) => [place.socialAccountId, place])) });
        },
        () => {
          if (!stale) setHeard(null);
        },
      );
    }, ASK_AFTER_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // The key holds everything asked about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!key || !heard || heard.scope !== scope) return { answers: NONE, exactAt: null };
  // `exactAt`: the answers are about exactly what is on screen now (words, accounts and minute), so a press may keep them.
  return { answers: heard.answers, exactAt: heard.key === key ? heard.at : null };
}

const NONE: ReadonlyMap<string, PlaceCheck> = new Map();
