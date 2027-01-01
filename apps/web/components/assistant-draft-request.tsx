'use client';

import { BrandVoice } from './brand-voice';
import { Copy } from 'lucide-react';
import Link from 'next/link';
import { useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';

/** A chat request, never a draft or a posting action until the person sends it to their assistant. */
export const FIRST_DRAFT_REQUEST = 'Ask what I want to share and which accounts to use, if any. Save one draft in Builtiz for my review. Don’t schedule or post.';

export function draftRequest(idea: string, noSocialAccounts: boolean) {
  const subject = idea.trim();
  if (!subject && !noSocialAccounts) return FIRST_DRAFT_REQUEST;
  const start = subject ? `Write a social post about this idea: ${subject}\n` : 'Ask what I want to share. ';
  return start + 'Save one draft in Builtiz for my review. Don’t schedule or post. Leave the accounts unselected.';
}

export function AssistantDraftRequest({ place, noSocialAccounts }: { place: 'settings' | 'approvals'; noSocialAccounts: boolean }) {
  const id = useId();
  const prompt = useRef<HTMLTextAreaElement>(null);
  const [status, setStatus] = useState('');
  const [idea, setIdea] = useState('');
  const [voice, setVoice] = useState('');
  const request = [draftRequest(idea, noSocialAccounts), voice].filter(Boolean).join('\n\n');
  const lastRequest = useRef(0);
  const copy = async () => {
    const attempt = ++lastRequest.current;
    try {
      await navigator.clipboard.writeText(request);
      if (attempt !== lastRequest.current) return;
      setStatus('Copied. Paste it in your chat.');
    } catch {
      if (attempt !== lastRequest.current) return;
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
      <label className="flex flex-col gap-1 text-body font-medium">
        Your idea (optional)
        <textarea
          className="block w-full min-w-0 resize-y rounded-md border border-input-edge bg-card p-2.5 text-body font-normal leading-6"
          placeholder="Our library now opens on Sundays."
          rows={2}
          autoComplete="off"
          value={idea}
          onChange={event => {
            lastRequest.current++;
            setIdea(event.currentTarget.value);
            setStatus('');
          }}
        />
      </label>
      <BrandVoice onChange={instruction => {
        lastRequest.current++;
        setVoice(instruction);
        setStatus('');
      }} />
      <textarea
        ref={prompt}
        id={id}
        readOnly
        value={request}
        rows={5}
        className="block w-full min-w-0 max-h-80 min-h-16 resize-y [field-sizing:content] border-l-2 border-input-edge bg-transparent pl-3 text-body leading-6 text-ink-secondary"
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
