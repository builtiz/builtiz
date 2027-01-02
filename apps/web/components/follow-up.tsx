'use client';

import { ChevronDown, Copy, CopyPlus } from 'lucide-react';
import { RULES } from '@builtiz/connectors/rules';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from './ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './ui/dialog';
import { BrandVoice } from './brand-voice';
import { NetworkIcon } from './network-mark';
import { currentAccount } from '../lib/current-account';
import { ApiProblem, createDraft, newId, readDraft, saveDraft } from '../lib/drafts-api';
import { loadDrafts } from '../lib/drafts-store';
import { followUpMedia, followUpRequest, followUpSource } from '../lib/follow-up';
import { readMedia } from '../lib/media-api';
import { ownedBy } from '../lib/owned-work';
import { listSocialAccounts } from '../lib/social-accounts-api';
import { shownName } from '../lib/shown-name';
import { say } from '../lib/toasts';

/** Starts with confirmed deliveries and never makes a schedule or changes the original post. */
export function FollowUp({ draftId, owner, iconOnly, title, tabIndex, deliveryIds }: {
  draftId: string; owner: string; iconOnly?: boolean; title?: string; tabIndex?: number; deliveryIds?: readonly string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<ReturnType<typeof followUpSource>>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reuseAccounts, setReuseAccounts] = useState(true);
  const [reuseVersions, setReuseVersions] = useState(true);
  const [reuseMedia, setReuseMedia] = useState(false);
  const [problem, setProblem] = useState('');
  const [existing, setExisting] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [voice, setVoice] = useState('');
  const requestField = useRef<HTMLTextAreaElement>(null);
  const requestId = useId();
  const request = useRef(0);
  const attempt = useRef<string | null>(null);
  const running = useRef(false);
  const copying = useRef(0);
  useEffect(() => () => { request.current++; }, []);

  const belongs = () => currentAccount() === owner;
  const valid = (token: number) => request.current === token && belongs();
  const calls = ownedBy(owner, currentAccount, {
    read: (sourceId: string) => readDraft(sourceId, owner),
    accounts: () => listSocialAccounts(owner),
    create: (input: Parameters<typeof createDraft>[0]) => createDraft(input, owner),
    save: (draft: Parameters<typeof saveDraft>[1], draftId: string) => saveDraft(draftId, draft, owner),
    media: (id: string) => readMedia(id, owner),
  });

  // A request can only carry a sample while its writing-sample picker is mounted.
  function clearVoice() {
    copying.current++;
    setCopyStatus('');
    setVoice('');
  }

  async function load() {
    const token = ++request.current;
    setLoading(true);
    setSource(null);
    clearVoice();
    setProblem('');
    try {
      const [draft, social] = await Promise.all([calls.read(draftId), calls.accounts()]);
      if (!valid(token)) return;
      const next = followUpSource(draft, social.accounts, !!social.images, !!social.videos, deliveryIds);
      setSource(next);
      if (!next) setProblem('There are no confirmed deliveries to use yet.');
    } catch {
      if (valid(token)) setProblem("Builtiz couldn't load the earlier post. Try again.");
    } finally {
      if (valid(token)) setLoading(false);
    }
  }

  function changeOpen(next: boolean) {
    if (running.current) return;
    clearVoice();
    setOpen(next);
    if (next) {
      if (attempt.current) return;
      setReuseAccounts(true);
      setReuseVersions(true);
      setReuseMedia(false);
      void load();
    } else request.current++;
  }

  const baseRequest = source && followUpRequest(source, reuseVersions);
  const aiRequest = baseRequest && (voice ? baseRequest + '\n\n' + voice : baseRequest);
  async function copyRequest() {
    if (!aiRequest || !belongs() || running.current || attempt.current) return;
    const token = request.current;
    const version = ++copying.current;
    try {
      await navigator.clipboard.writeText(aiRequest);
      if (valid(token) && copying.current === version) setCopyStatus('Request copied. Paste it into your AI assistant.');
    } catch {
      if (!valid(token) || copying.current !== version) return;
      requestField.current?.focus();
      requestField.current?.select();
      setCopyStatus('Copy the selected request text.');
    }
  }

  async function create() {
    if (!source || !belongs() || running.current || existing) return;
    const token = request.current;
    running.current = true;
    clearVoice();
    setBusy(true);
    setProblem('');
    let created = false;
    const copyId = attempt.current ?? newId();
    attempt.current = copyId;
    try {
      // Check retention first. A missing file does not prevent a new draft with the previous words.
      const ready = reuseMedia ? await Promise.all(source.media.map(async file => {
        try {
          const result = await calls.media(file.id);
          return result.state === 'ready' && result.id === file.id ? file.id : null;
        } catch { return null; }
      })) : [];
      const media = followUpMedia(source, ready.filter((file): file is string => file !== null));
      const result = await calls.create({
        id: copyId, title: source.title, text: source.text,
        socialAccountIds: reuseAccounts ? source.destinations.map(account => account.id) : [],
        ...(reuseVersions ? { versions: source.versions } : {}),
      });
      created = true;
      if (result.existed) {
        // Another tab may have changed a draft created before an interrupted response.
        if (valid(token)) {
          setExisting(copyId);
          setProblem('The new draft already exists. Open it to check the saved content.');
        }
        return;
      }
      if (source.formatted || (reuseVersions && source.formattedVersions.length) || media.media.length) {
        await calls.save({
          title: source.title, text: source.text, revision: result.draft.revision,
          ...(source.formatted ? { formatted: true as const } : {}),
          ...(reuseVersions && source.formattedVersions.length ? { formattedVersions: source.formattedVersions } : {}),
          ...(media.media.length ? media : {}),
        }, copyId);
      }
      if (valid(token)) {
        if (reuseMedia && ready.includes(null)) say('Some earlier media could not be reused. Check the new draft.', { tone: 'news' });
        loadDrafts(true);
        setOpen(false);
        attempt.current = null;
        router.push(`/drafts/${copyId}`);
      }
    } catch (error) {
      if (valid(token)) {
        if (created) {
          setExisting(copyId);
          setProblem('Your new draft was created. Open it to check which details were saved.');
          loadDrafts(true);
        } else if (error instanceof ApiProblem && [400, 404, 409].includes(error.status)) {
          attempt.current = null;
          setProblem("Builtiz couldn't create the draft. Check your account choices or try again.");
        } else setProblem("Builtiz couldn't confirm the new draft. Try again.");
      }
    } finally {
      running.current = false;
      if (valid(token)) setBusy(false);
    }
  }

  return (
    <Dialog open={open && belongs()} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant={iconOnly ? 'ghost' : 'outline'} size={iconOnly ? 'icon' : 'sm'} tabIndex={tabIndex}
          className={iconOnly ? 'mt-1.5 self-start pointer-coarse:size-11' : 'pointer-coarse:h-11'}
          aria-label={iconOnly || title ? `Draft a follow-up to ${title || 'this post'}` : undefined} title={iconOnly ? 'Draft a follow-up' : undefined}>
          <CopyPlus aria-hidden="true" />{iconOnly ? null : 'Draft a follow-up'}
        </Button>
      </DialogTrigger>
      <DialogContent closeDisabled={busy} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogTitle>Draft a follow-up</DialogTitle>
        <DialogDescription>Start from the words that were posted. Edit them and choose a new time in the editor.</DialogDescription>
        {loading ? <p role="status">Loading your earlier post…</p> : null}
        {source ? <div className="grid gap-3">
          <div className="rounded-lg bg-muted p-3">
            <p className="font-semibold break-words">{source.title}</p>
            {source.text ? <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-ink-secondary">{source.text}</p> : null}
          </div>
          <div role="group" aria-label="Details to reuse" className="grid gap-2">
            <label className="flex items-start gap-2 rounded-lg border p-3">
              <input type="checkbox" checked={reuseAccounts && source.destinations.length > 0} disabled={busy || !!attempt.current || !source.destinations.length}
                onChange={event => setReuseAccounts(event.target.checked)} className="mt-0.5 size-5 shrink-0 accent-foreground" />
              <span className="min-w-0 flex-1 font-medium">Keep the previous accounts
                <span className="mt-1 flex flex-col gap-1 text-sm font-normal text-ink-secondary">
                  {source.destinations.map(account => <span key={account.id} className="flex items-center gap-1 break-all"><NetworkIcon network={account.network} className="size-4 shrink-0" />{RULES[account.network].name} · {shownName(account)}</span>)}
                  {!source.destinations.length ? 'No earlier accounts are connected.' : null}
                  {source.destinations.length > 0 && source.unavailableAccounts > 0 ? 'Accounts that need reconnecting or were removed will be left out.' : null}
                </span>
              </span>
            </label>
            {!!Object.keys(source.versions).length && <label className="flex items-start gap-2 rounded-lg border p-3">
              <input type="checkbox" checked={reuseVersions} disabled={busy || !!attempt.current} onChange={event => {
                  const keep = event.target.checked;
                  if (!followUpRequest(source, keep)) clearVoice();
                  else {
                    copying.current++;
                    setCopyStatus('');
                  }
                  setReuseVersions(keep);
                }} className="mt-0.5 size-5 shrink-0 accent-foreground" />
              <span><strong className="font-medium">Keep network versions</strong><span className="block text-sm text-ink-secondary">Reuse the latest confirmed words for each network.</span></span>
            </label>}
            {!!source.media.length && <label className="flex items-start gap-2 rounded-lg border p-3">
              <input type="checkbox" checked={reuseMedia} disabled={busy || !!attempt.current} onChange={event => setReuseMedia(event.target.checked)} className="mt-0.5 size-5 shrink-0 accent-foreground" />
              <span><strong className="font-medium">Reuse media ({source.media.length})</strong><span className="block text-sm text-ink-secondary">Include files still kept from the earlier post.</span></span>
            </label>}
          </div>
          {source.differingVersions && <p className="text-sm text-ink-secondary">Where accounts on one network used different words, the latest version is used.</p>}
          <p className="text-sm text-ink-secondary">Nothing will post until you choose to send or schedule the new draft.</p>
        </div> : null}
        {problem ? <p role="status" className="rounded-lg bg-muted p-3 text-sm">{problem}</p> : null}
        {existing ? <Button asChild><Link href={`/drafts/${existing}`} onClick={() => loadDrafts(true)}>Open new draft</Link></Button> :
          source ? <Button disabled={busy} onClick={() => void create()}>{busy ? 'Creating draft…' : attempt.current ? 'Try again' : 'Create follow-up draft'}</Button> : !loading ? <Button variant="outline" onClick={() => void load()}>Try again</Button> : null}
        {aiRequest && !existing && !attempt.current ? <details className="group border-t pt-1">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 font-medium text-link">
            Rewrite with AI <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
          </summary>
          <div className="grid min-w-0 gap-2 pt-1">
            <p className="text-sm text-ink-secondary">Review these words before sharing them in your AI assistant. Copying leaves your drafts unchanged.</p>
            <BrandVoice onChange={instruction => {
              copying.current++;
              setVoice(instruction);
              setCopyStatus('');
            }} />
            <label htmlFor={requestId} className="sr-only">AI follow-up request</label>
            <textarea ref={requestField} id={requestId} value={aiRequest} readOnly rows={5}
              className="block w-full min-w-0 resize-y rounded-lg border border-input-edge bg-card p-3 text-body leading-6" />
            <Button type="button" variant="outline" disabled={busy} onClick={() => void copyRequest()} className="min-h-11 justify-self-start"><Copy aria-hidden="true" /> Copy AI request</Button>
            <p role="status" className="text-sm text-ink-secondary empty:sr-only">{copyStatus}</p>
          </div>
        </details> : null}
      </DialogContent>
    </Dialog>
  );
}
