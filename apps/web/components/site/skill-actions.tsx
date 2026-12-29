'use client';

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { countToolUse } from '@/lib/site-analytics';

const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

/** A link to a skill's ZIP. It works without JavaScript; with it, the download counts as the tool's use. */
export function SkillDownload({ name, className, children, ...props }: { name: string; className?: string; children: ReactNode; 'data-main'?: string }) {
  return <a {...props} className={className} href={`/downloads/${name}.zip`} download onClick={countToolUse}>{children}</a>;
}

/**
 * The skill's instructions, for an assistant that takes no ZIP: a button that copies them, and the words themselves
 * under it, drawn by the server, so they can be read first and selected by hand when copying fails.
 */
export function SkillInstructions({ text }: { text: string }) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const [result, setResult] = useState<'copied' | 'failed' | null>(null);
  const words = useRef<HTMLDetailsElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(timer.current ?? undefined), []);

  async function copy() {
    countToolUse();
    clearTimeout(timer.current ?? undefined);
    try {
      await navigator.clipboard.writeText(text);
      setResult('copied');
      timer.current = setTimeout(() => setResult(null), 4000);
    } catch {
      // Stays until the next try: the person now copies by hand.
      if (words.current) words.current.open = true;
      setResult('failed');
    }
  }

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="outline" size="hero" className="h-auto min-h-12 max-w-full shrink border-input-edge/60 py-2 whitespace-normal" disabled={!interactive} onClick={() => void copy()}>
          {result === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}Copy the instructions
        </Button>
        <span role="status" className="text-body">{result === 'copied' ? 'Copied' : result === 'failed' ? 'Select the instructions below and copy them.' : ''}</span>
      </div>
      <noscript><p className="mt-2 text-body text-ink-secondary">Open “Read the instructions”, then select and copy them.</p></noscript>
      <details ref={words} className="mt-2">
        <summary className="w-fit cursor-pointer rounded-md py-3 text-lead leading-5 font-semibold underline underline-offset-4 hover:decoration-2 active:decoration-2">Read the instructions</summary>
        <div tabIndex={0} role="region" aria-label="Skill instructions" className="max-h-[min(24rem,60vh)] max-w-[40rem] scroll-mt-24 overflow-y-auto rounded-xl bg-background p-4 text-body leading-6 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</div>
      </details>
    </>
  );
}
