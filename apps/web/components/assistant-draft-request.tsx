'use client';

import { Copy } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

/** A chat request, never a draft or a posting action until the person sends it to their assistant. */
export const FIRST_DRAFT_REQUEST = 'Ask what I want to share and which accounts to use, if any. Save one draft in Builtiz for my review. Don’t schedule or post.';

export function AssistantDraftRequest({ place, noSocialAccounts }: { place: 'settings' | 'approvals'; noSocialAccounts: boolean }) {
  const id = useId();
  const prompt = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(FIRST_DRAFT_REQUEST);
      setStatus('Copied. Paste it in your chat.');
    } catch {
      // If clipboard access is unavailable, leave the exact request selected for keyboard and touch users.
      prompt.current?.focus();
      prompt.current?.select();
      setStatus('Copy the selected request and paste it into your connected AI assistant.');
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-3 rounded-xl border border-input-edge/40 bg-secondary/40 p-3 text-left text-foreground sm:p-4">
      <div>
        <label htmlFor={id} className="text-body font-semibold">Start a draft in chat</label>
        <p className="mt-1 text-body text-ink-secondary">
          {place === 'settings' ? 'Paste this request into your connected assistant. Review the saved draft in Approvals.' : 'Paste this request into your assistant. The draft will appear here once saved.'}
        </p>
      </div>
      <textarea
        ref={prompt}
        id={id}
        readOnly
        value={FIRST_DRAFT_REQUEST}
        rows={5}
        className="block w-full min-w-0 min-h-20 resize-y rounded-md [field-sizing:content] border border-input-edge/60 bg-card p-2.5 text-body leading-6"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" className="min-h-11 min-w-0 whitespace-normal max-sm:flex-1 max-sm:px-2 max-sm:leading-tight" onClick={() => void copy()}>
          <Copy aria-hidden="true" /> Copy request
        </Button>
        <Button variant="outline" asChild className="min-h-11 min-w-0 whitespace-normal max-sm:flex-1 max-sm:px-2 max-sm:leading-tight">
          {place === 'settings' ? <Link href="/approvals">Open Approvals</Link> : <Link href="/drafts/new">New post</Link>}
        </Button>
      </div>
      <p role="status" className="text-body text-ink-secondary empty:sr-only">{status}</p>
      {noSocialAccounts ? (
        <p className="text-body text-ink-secondary">
          You can start a draft before connecting social accounts.{' '}
          <Link href="/social-accounts" className="font-semibold text-link underline">Connect an account</Link>
        </p>
      ) : null}
      {place === 'approvals' ? (
        <Link href="/settings#ai-assistants" className="self-start rounded-sm py-2 text-body font-semibold text-link underline pointer-coarse:min-h-11">
          Manage assistant access
        </Link>
      ) : null}
    </div>
  );
}
