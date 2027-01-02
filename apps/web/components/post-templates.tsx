'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { FileText, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { theSession } from '@/lib/session-store';
import { deleteTemplate, POST_STARTERS, readTemplates, retainedTemplateDraftId, TEMPLATE_NAME_MAX, type PostTemplate, type NewTemplateDraftResult } from '@/lib/post-templates';
import { listPostTemplates, putPostTemplate, removePostTemplate, TemplateProblem } from '@/lib/post-templates-api';
import { readOnReturn } from '@/lib/read-on-return';

type Change =
  | { kind: 'save' | 'undo' | 'import'; item: PostTemplate }
  | { kind: 'remove'; item: PostTemplate };

export function PostTemplates({ owner, words, canInsert, insert, readWords, createNew }: {
  owner: string;
  words: string | null;
  canInsert: boolean;
  insert: (text: string) => boolean;
  readWords: () => string | null;
  createNew: (id: string, text: string, stillHere: () => boolean) => Promise<NewTemplateDraftResult>;
}) {
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState<PostTemplate[]>([]);
  const [selected, setSelected] = useState<PostTemplate | null>(null);
  const [name, setName] = useState('');
  const [openedWords, setOpenedWords] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [removed, setRemoved] = useState<PostTemplate | null>(null);
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Change | null>(null);
  const [device, setDevice] = useState<PostTemplate[]>([]);
  const [newAttempt, setNewAttempt] = useState<{ draftId: string; template: PostTemplate } | null>(null);
  // A lost response keeps the original ID even when the chooser is dismissed.
  // A chosen template can be retried later without creating a second draft.
  const [unconfirmedIds, setUnconfirmedIds] = useState<Record<string, string>>({});
  const retryKey = (text: string) => JSON.stringify([owner, text]);
  const undoButton = useRef<HTMLButtonElement>(null);
  const focusUndo = useRef(false);
  // The chooser may close before a fresh account list can confirm a lost response.
  const uncertainRemoval = useRef<Change | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const request = useRef(0);
  const changing = useRef(false);
  const fieldId = useId();
  const belongs = useCallback(() => theSession().stillSignedInAs(owner), [owner]);

  const refresh = useCallback(async () => {
    if (!belongs() || changing.current) return;
    const asked = ++request.current;
    setLoading(true);
    try {
      const templates = await listPostTemplates(owner);
      if (request.current !== asked || !belongs()) return;
      setSaved(templates);
      const change = uncertainRemoval.current;
      if (change?.kind === 'remove' && !templates.some(item => item.id === change.item.id)) {
        uncertainRemoval.current = null;
        setPending(null);
        focusUndo.current = true;
        setRemoved(change.item);
        setStatus('Template removed.');
      } else if (change?.kind === 'undo' && templates.some(item =>
        item.id === change.item.id && item.name === change.item.name && item.text === change.item.text)) {
        uncertainRemoval.current = null;
        setPending(null);
        setRemoved(null);
        setStatus('Template restored.');
      }
      setSelected(item => item && !POST_STARTERS.some(starter => starter.id === item.id)
        ? templates.find(template => template.id === item.id) ?? null : item);
      setReady(true);
      // A matching server record confirms a previous successful import, even if its response was lost.
      // Never upload any local words during a read. The remote UUID also prevents deleted imports from coming back.
      try {
        const local = readTemplates(owner, window.localStorage);
        for (const item of local) {
          if (templates.some(template => template.id === item.id && template.name === item.name.trim() && template.text === item.text)) {
            deleteTemplate(owner, window.localStorage, item.id);
          }
        }
        setDevice(readTemplates(owner, window.localStorage));
      } catch {
        setDevice([]);
      }
    } catch {
      if (request.current === asked && belongs()) {
        setReady(false);
        setStatus('Could not load your templates. Try again.');
      }
    } finally {
      if (request.current === asked && belongs()) setLoading(false);
    }
  }, [belongs, owner]);

  useEffect(() => {
    if (!open) return;
    return readOnReturn({ document, window }, () => void refresh());
  }, [open, refresh]);

  useEffect(() => {
    if (open && removed && ready && !loading && !busy && focusUndo.current && undoButton.current) {
      focusUndo.current = false;
      undoButton.current.focus({ preventScroll: true });
    }
  }, [open, removed, ready, loading, busy]);

  function changeOpen(value: boolean) {
    if (changing.current) return;
    ++request.current;
    setOpen(value);
    setStatus(value && removed ? 'Template removed.' : '');
    setSelected(null);
    setNewAttempt(null);
    setPending(null);
    setName('');
    setOpenedWords(value ? readWords() : null);
    setSaved([]);
    setDevice([]);
    setLoading(false);
    setReady(false);
    if (value && belongs()) void refresh();
  }

  async function apply(change: Change) {
    if (!belongs() || changing.current || loading) return;
    changing.current = true;
    ++request.current;
    uncertainRemoval.current = null;
    setPending(null);
    setBusy(true);
    setStatus('');
    try {
      if (change.kind === 'remove') {
        await removePostTemplate(owner, change.item.id);
        if (!belongs()) return;
        setSaved(items => items.filter(item => item.id !== change.item.id));
        setSelected(item => item?.id === change.item.id ? null : item);
        focusUndo.current = true;
        setRemoved(change.item);
        setStatus('Template removed.');
      } else {
        const template = await putPostTemplate(owner, change.item);
        if (!belongs()) return;
        setSaved(items => [...items.filter(item => item.id !== template.id), template].sort((a, b) => a.name.localeCompare(b.name)));
        if (change.kind === 'save') setName('');
        if (change.kind === 'undo') setRemoved(null);
        if (change.kind === 'import') {
          try {
            deleteTemplate(owner, window.localStorage, change.item.id);
          } catch {
            // Account copy is confirmed. A surviving local copy has the same ID and cannot restore a deleted account copy.
          }
          setDevice(items => items.filter(item => item.id !== change.item.id));
        }
        setStatus(change.kind === 'undo' ? 'Template restored.' : 'Template saved to your account.');
      }
    } catch (problem) {
      if (!belongs()) return;
      const refusal = problem instanceof TemplateProblem && problem.status > 0 && problem.status < 500;
      if (!refusal) {
        if (change.kind === 'remove' || change.kind === 'undo') uncertainRemoval.current = change;
        setPending(change);
      }
      setStatus(refusal && problem.sentence ? problem.sentence : 'Could not confirm the change. Try again.');
    } finally {
      changing.current = false;
      if (belongs()) {
        setBusy(false);
        void refresh();
      }
    }
  }

  function save() {
    if (!belongs() || !ready || pending) return;
    const text = readWords();
    if (!text || text !== openedWords || text !== words) {
      setStatus('The draft changed. Check the saved words and try again.');
      return;
    }
    const item = { id: crypto.randomUUID(), name: name.trim(), text };
    void apply({ kind: 'save', item });
  }

  function discardLocal(item: PostTemplate) {
    if (!belongs()) return;
    try {
      deleteTemplate(owner, window.localStorage, item.id);
      setDevice(items => items.filter(candidate => candidate.id !== item.id));
      setStatus('Device copy removed.');
    } catch {
      setStatus('Could not remove the device copy.');
    }
  }

  async function insertTemplate() {
    if (!belongs() || busy || pending || changing.current) return;
    if (!newAttempt && (!selected || (!POST_STARTERS.some(starter => starter.id === selected.id) && (!ready || loading || !saved.some(item => item.id === selected.id))))) return;
    if (canInsert && !newAttempt && selected && !unconfirmedIds[retryKey(selected.text)]) {
      if (insert(selected.text)) changeOpen(false);
      else setStatus('Your draft has changed. Use a new draft for this template.');
      return;
    }
    const attempt = newAttempt ?? (selected ? { draftId: unconfirmedIds[retryKey(selected.text)] ?? crypto.randomUUID(), template: selected } : null);
    if (!attempt) return;
    setNewAttempt(attempt);
    changing.current = true;
    setBusy(true);
    setStatus('Preparing your new draft…');
    const result = await createNew(attempt.draftId, attempt.template.text, () => mounted.current && belongs());
    changing.current = false;
    if (!mounted.current || !belongs()) return;
    setBusy(false);
    const key = retryKey(attempt.template.text);
    setUnconfirmedIds(ids => {
      const next = { ...ids };
      const keep = retainedTemplateDraftId(attempt.draftId, ids[key], result);
      if (keep) next[key] = keep;
      else delete next[key];
      return next;
    });
    if (result === 'created') {
      setNewAttempt(null);
      setOpen(false);
    } else if (result === 'save') {
      setNewAttempt(null);
      setStatus('Wait for the current draft to save and its files to finish uploading. Try again.');
    } else if (result === 'refused' || result === 'id_taken') {
      setNewAttempt(null);
      if (result === 'refused' && unconfirmedIds[key]) {
        setStatus('The latest request was refused. The earlier draft is still unconfirmed. Check Drafts or try again.');
      } else {
        setStatus('Could not create the new draft. Choose a template again or return to writing.');
      }
    } else if (result === 'unconfirmed') {
      setStatus('Could not confirm the new draft. Try opening it again, or check Drafts before continuing.');
    }
  }

  const preview = newAttempt?.template ?? selected;
  const retryingDraft = !!preview && (newAttempt !== null || !!unconfirmedIds[retryKey(preview.text)]);
  return (
    <Dialog open={open && belongs()} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button className="mt-3 text-body text-ink-secondary max-sm:px-2 pointer-coarse:h-11" variant="ghost" size="sm">
          <FileText aria-hidden="true" className="@max-[22rem]/words:pointer-fine:hidden" />Templates
        </Button>
      </DialogTrigger>
      <DialogContent closeDisabled={busy} className="max-h-[calc(100dvh-2rem)] overflow-y-auto gap-4 p-4 sm:max-w-xl sm:p-6">
        <div className="pr-7">
          <DialogTitle>Post templates</DialogTitle>
          <DialogDescription className="mt-1">Start with a familiar format or reuse your own words. Templates you save are available on your signed-in devices.</DialogDescription>
        </div>
        <section className="grid gap-2" aria-label="Ready-made starters">
          <h3 className="text-sm font-semibold">Ready-made starters</h3>
          <div className="grid grid-cols-2 gap-2">
            {POST_STARTERS.map((starter) => (
              <Button key={starter.id} variant="outline" className="min-h-11 whitespace-normal text-left justify-start aria-pressed:border-scheduled-foreground/40 aria-pressed:bg-scheduled" aria-pressed={selected?.id === starter.id} disabled={busy || !!newAttempt} onClick={() => setSelected(starter)}>
                <FileText aria-hidden="true" />{starter.name}
              </Button>
            ))}
          </div>
        </section>
        {loading ? <p role="status" className="text-sm text-ink-secondary">Checking your account templates…</p> : null}
        {!loading && !ready ? <Button variant="outline" onClick={() => void refresh()}>Try loading templates again</Button> : null}
        {ready && saved.length ? <section className="grid gap-2" aria-label="Your templates">
          <h3 className="text-sm font-semibold">Your templates</h3>
          <ul className="divide-y rounded-xl border">
            {saved.map((item) => <li className="flex items-center gap-2 p-1.5" key={item.id}>
              <Button variant="ghost" aria-pressed={selected?.id === item.id} disabled={busy || !!newAttempt} className="min-w-0 flex-1 min-h-11 justify-start whitespace-normal text-left [overflow-wrap:anywhere] aria-pressed:bg-scheduled" onClick={() => setSelected(item)}>{item.name}</Button>
              <Button variant="ghost" size="icon" disabled={busy || loading || !!pending || !!newAttempt} onClick={() => void apply({ kind: 'remove', item })} aria-label={`Remove ${item.name}`}><Trash2 aria-hidden="true" /></Button>
            </li>)}
          </ul>
        </section> : null}
        {preview ? <section aria-label="Selected template" className="grid gap-2 rounded-xl border bg-muted/45 p-3">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{preview.name}</h3>
          <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{preview.text}</p>
          <Button className="min-h-11 w-full" onClick={() => void insertTemplate()} disabled={busy || !!pending || (!newAttempt && !POST_STARTERS.some(starter => starter.id === preview.id) && (!ready || loading))}>
            {retryingDraft ? (busy ? 'Opening draft…' : 'Try opening new draft again') : canInsert ? 'Use in draft' : 'Use in new draft'}
          </Button>
          <p className="text-xs text-ink-secondary">{canInsert && !retryingDraft ? 'Edit the words before posting. Your draft saves as you type.' : 'Builtiz saves your current draft first. Edit the new draft before posting.'}</p>
          {newAttempt && !busy ? (
            <Button variant="outline" onClick={() => {
              setNewAttempt(null);
              setSelected(null);
              setStatus('Choose another template or close this window to check Drafts.');
            }}>Back to templates</Button>
          ) : null}
        </section> : null}
        {openedWords && ready ? <section className="grid gap-2 border-t pt-4" aria-label="Save a template">
          <label htmlFor={fieldId} className="text-sm font-semibold">Save shared words as a template</label>
          <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); if (!busy && !loading && !pending && !newAttempt && name.trim()) save(); }}>
            <Input id={fieldId} className="min-w-0 flex-1" placeholder="Template name" value={name} maxLength={TEMPLATE_NAME_MAX} onChange={event => setName(event.target.value)} />
            <Button variant="outline" type="submit" disabled={!name.trim() || busy || loading || !!pending || !!newAttempt}><Plus aria-hidden="true" />Save</Button>
          </form>
        </section> : ready ? <p className="border-t pt-3 text-sm text-ink-secondary">Save a draft with shared plain text to reuse it here.</p> : null}
        {ready && device.length ? <section aria-label="Templates on this device" className="grid gap-2 rounded-xl border p-3">
          <h3 className="font-semibold">Templates on this device</h3>
          <p className="text-sm text-ink-secondary">Import a template you want to keep in your account, or remove the device copy.</p>
          {device.map(item => <div key={item.id} className="grid gap-2 border-t pt-3">
            <p className="text-body font-semibold [overflow-wrap:anywhere]">{item.name}</p>
            <p className="line-clamp-2 text-sm text-ink-secondary [overflow-wrap:anywhere]">{item.text}</p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" disabled={busy || loading || !!pending || !!newAttempt} onClick={() => void apply({kind: 'import', item})}>Import to account</Button>
              <Button variant="ghost" disabled={busy || !!pending || !!newAttempt} onClick={() => discardLocal(item)}>Remove device copy</Button>
            </div>
          </div>)}
        </section> : null}
        <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-wrap items-center justify-between gap-2 border-t bg-popover px-4 py-2 text-sm sm:-mx-6 sm:-mb-6 sm:px-6">
          <p role="status" className="min-w-0 flex-1 [overflow-wrap:anywhere]">{status || (removed ? 'Template removed.' : '')}</p>
          {pending ? <Button variant="outline" disabled={busy || loading} onClick={() => void apply(pending)}>Try again</Button> : null}
          {removed ? <Button ref={undoButton} variant="outline" className="min-h-11" disabled={busy || loading || !!pending || !ready || !!newAttempt} onClick={() => void apply({kind: 'undo', item: {...removed, id: crypto.randomUUID()}})}>Undo remove</Button> : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
