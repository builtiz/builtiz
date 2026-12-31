'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { readPublishingPreferences, type PublishingPreferences } from './publishing-preferences';
import { currentAccount } from './current-account';

export function usePublishingPreferences(owner: string | null, enabled = true) {
  const [state, setState] = useState<{ owner: string; value: PublishingPreferences | null; ready: boolean } | null>(null);
  const generation = useRef(0);
  const reset = useCallback(() => {
    generation.current += 1;
    setState(null);
  }, []);
  const refresh = useCallback(async () => {
    if (!enabled || !owner || currentAccount() !== owner) return;
    const asked = ++generation.current;
    setState(null);
    try {
      const value = await readPublishingPreferences(owner);
      if (generation.current === asked && currentAccount() === owner) setState({ owner, value, ready: true });
    } catch {
      if (generation.current === asked && currentAccount() === owner) setState({ owner, value: null, ready: true });
    }
  }, [enabled, owner]);
  useEffect(() => {
    if (enabled) void refresh();
    return () => { generation.current += 1; };
  }, [enabled, refresh]);
  const replace = useCallback((value: PublishingPreferences) => {
    if (!owner || currentAccount() !== owner) return;
    generation.current += 1;
    setState({ owner, value, ready: true });
  }, [owner]);
  return { value: owner && state?.owner === owner ? state.value : null, ready: !owner || (state?.owner === owner && state.ready), refresh, replace, reset };
}
