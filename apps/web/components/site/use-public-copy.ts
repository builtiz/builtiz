'use client';

import { useEffect, useRef, useState } from 'react';

/** Select only the displayed request, never its surrounding instructions or a newly selected draft. */
function selectForCopy(textId: string, text: string) {
  const words = document.getElementById(textId);
  const selection = window.getSelection();
  if (!words || words.textContent !== text || !selection || !words.getClientRects().length) return false;
  const range = document.createRange();
  range.selectNodeContents(words);
  selection.removeAllRanges();
  selection.addRange(range);
  return !selection.isCollapsed;
}

export function usePublicCopy(textId: string, text: string) {
  const [state, setState] = useState<'copied' | 'selected' | 'unavailable' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(timer.current ?? undefined), []);
  useEffect(() => {
    if (state !== 'selected') return;
    function clearHint() {
      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !document.getElementById(textId)?.contains(selection.anchorNode)) setState(null);
    }
    document.addEventListener('selectionchange', clearHint);
    return () => document.removeEventListener('selectionchange', clearHint);
  }, [state, textId]);
  async function copy() {
    clearTimeout(timer.current ?? undefined);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      timer.current = setTimeout(() => setState(null), 2000);
    } catch {
      setState(selectForCopy(textId, text) ? 'selected' : 'unavailable');
    }
  }
  const manual = state === 'selected' || state === 'unavailable';
  const message = state === 'copied' ? 'Copied.' : state === 'selected' ? 'Copy the highlighted text.' :
    state === 'unavailable' ? 'Select the text and copy it yourself.' : '';
  return { copy, copied: state === 'copied', manual, message };
}
