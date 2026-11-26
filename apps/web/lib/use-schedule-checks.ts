'use client';

import type { PlaceCheck } from '@builtiz/contracts';
import { useEffect, useState } from 'react';
import { checkPlaces } from './drafts-api';

/** How long typing must stop before the API is asked again. */
const ASK_AFTER_MS = 700;

/**
 * Asks the API, once typing has stopped, whether each chosen account of a network that counts its posts (X) can
 * take this post (lib/schedule-checks.ts says which). Answers what it last heard, by account. A failed ask answers
 * nothing: Schedule asks again itself, and says so if one is past its limit.
 */
export function useScheduleChecks(input: { draftId: string | null; places: ReadonlyArray<{ socialAccountId: string; text: string }>; publishAt: number; owner: string | null }): ReadonlyMap<string, PlaceCheck> {
  const [answers, setAnswers] = useState<ReadonlyMap<string, PlaceCheck>>(new Map());
  // One key per ask: the same places, words and day are never asked twice in a row.
  const day = Math.floor(input.publishAt / 86_400_000);
  const key = input.draftId && input.places.length > 0 ? JSON.stringify([input.draftId, input.places, day]) : null;
  useEffect(() => {
    if (!key || !input.draftId) {
      setAnswers((now) => (now.size === 0 ? now : new Map()));
      return;
    }
    let stale = false;
    const timer = setTimeout(() => {
      checkPlaces(input.draftId!, input.places, new Date(input.publishAt), input.owner).then(
        (answer) => {
          if (!stale) setAnswers(new Map(answer.places.map((place) => [place.socialAccountId, place])));
        },
        () => undefined,
      );
    }, ASK_AFTER_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // The key holds everything asked about.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return answers;
}
