'use client';

import { Bookmark, CalendarClock, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PostTemplate, SavedChoice, SocialAccount } from '@builtiz/contracts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { ApiProblem, newId } from '@/lib/drafts-api';
import { currentAccount } from '@/lib/current-account';
import { listSavedChoices } from '@/lib/saved-choices-api';
import { listPostTemplates } from '@/lib/post-templates-api';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { RULES } from '@builtiz/connectors/rules';
import { shownName } from '@/lib/shown-name';
import { readPublishingPreferences, savePublishingPreferences, type PostingSlot, type PublishingSetup, type PublishingPreferences } from '@/lib/publishing-preferences';
import { usePublishingPreferences } from '@/lib/use-publishing-preferences';
import { dayOf, takenTimes, upcomingRange } from '@/lib/calendar-dates';
import { useCalendarRange } from '@/lib/calendar-store';
import { nextPreferredTime } from '@/lib/next-free-time';
import type { NewTemplateDraftResult } from '@/lib/post-templates';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const slotWords = (slot: PostingSlot) => `${DAYS[slot.weekday]} ${slot.time}`;
const slotSummary = (slots: PostingSlot[]) => slots.map(slotWords).join(' · ');
const validClock = (clock: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(clock);

function SlotFields({ slots, setSlots, busy }: { slots: PostingSlot[]; setSlots: (slots: PostingSlot[]) => void; busy: boolean }) {
  const [weekday, setWeekday] = useState(1);
  const [time, setTime] = useState('09:00');
  const duplicate = slots.some(slot => slot.weekday === weekday && slot.time === time);
  return (
    <div className="grid gap-2">
      {slots.length ? <ul className="grid gap-1">
        {slots.map(slot => <li key={slotWords(slot)} className="flex items-center justify-between gap-2 rounded-lg bg-muted px-3 py-1">
          <span className="text-sm">{slotWords(slot)}</span>
          <Button size="icon" variant="ghost" disabled={busy} onClick={() => setSlots(slots.filter(item => item !== slot))} aria-label={`Remove ${slotWords(slot)}`}><Trash2 aria-hidden="true" /></Button>
        </li>)}
      </ul> : <p className="text-sm text-ink-secondary">No preferred times yet.</p>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold">Day
          <NativeSelect value={String(weekday)} disabled={busy} onChange={e => setWeekday(Number(e.target.value))}>
            {DAYS.map((day, i) => <option key={day} value={i}>{day}</option>)}
          </NativeSelect>
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold">Local time
          <Input type="time" value={time} disabled={busy} onChange={e => setTime(e.target.value)} />
        </label>
        <Button variant="outline" disabled={busy || duplicate || !validClock(time) || slots.length >= 21} onClick={() => setSlots([...slots, { weekday, time }].sort((a, b) => a.weekday - b.weekday || a.time.localeCompare(b.time)))}>
          <Plus aria-hidden="true" />Add
        </Button>
      </div>
      {duplicate ? <p className="text-xs text-ink-secondary">This time is already listed.</p> : null}
    </div>
  );
}

export function PostingTimesButton({ owner, zone }: { owner: string; zone: string }) {
  const [open, setOpen] = useState(false);
  const prefs = usePublishingPreferences(owner, open);
  const [editing, setEditing] = useState<PostingSlot[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const working = useRef(false);
  const slots = editing ?? prefs.value?.slots ?? [];
  async function save() {
    if (!prefs.value || working.current || currentAccount() !== owner) return;
    working.current = true;
    setBusy(true);
    try {
      const value = await savePublishingPreferences(owner, { ...prefs.value, slots });
      if (currentAccount() !== owner) return;
      prefs.replace(value);
      setEditing(null);
      setStatus('Posting times saved.');
    } catch (problem) {
      if (currentAccount() !== owner) return;
      setStatus('Could not save your times. Try again.');
      if (problem instanceof ApiProblem && problem.status === 409) {
        setStatus('Your preferences changed elsewhere. Review the latest times before saving again.');
        setEditing(null);
        await prefs.refresh();
      }
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onOpenChange={value => { if (!working.current) { prefs.reset(); setOpen(value); setEditing(null); setStatus(''); } }}>
      <DialogTrigger asChild>
        <Button variant="secondary" className="min-h-10 max-sm:w-full"><CalendarClock aria-hidden="true" />Posting times</Button>
      </DialogTrigger>
      <DialogContent closeDisabled={busy} className="gap-4 max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:max-w-lg sm:p-6">
        <div className="pr-6">
          <DialogTitle>Your posting times</DialogTitle>
          <DialogDescription className="mt-1">Builtiz suggests these weekly times when you write a new post. Each post still needs review and scheduling.</DialogDescription>
        </div>
        {prefs.value ? <>
          <p className="text-sm font-semibold">{zone.replaceAll('_', ' ')} time</p>
          <SlotFields slots={slots} setSlots={setEditing} busy={busy} />
          <p className="text-xs text-ink-secondary">When no preferred time is available, choose any time in the editor.</p>
          <Button disabled={busy || editing === null} onClick={() => void save()}>{busy ? 'Saving…' : 'Save posting times'}</Button>
        </> : prefs.ready ? <Button variant="outline" onClick={() => void prefs.refresh()}>Try loading times again</Button> : <p role="status">Loading your posting times…</p>}
        {status ? <p role="status" className="text-sm">{status}</p> : null}
      </DialogContent>
    </Dialog>
  );
}

type Sources = { templates: PostTemplate[]; groups: SavedChoice[]; accounts: SocialAccount[] };

async function readSources(owner: string): Promise<Sources> {
  const [templates, groups, social] = await Promise.all([listPostTemplates(owner), listSavedChoices(owner), listSocialAccounts(owner)]);
  if (currentAccount() !== owner) throw new ApiProblem(401);
  return { templates, groups, accounts: social.accounts };
}

function resolveSetup(setup: PublishingSetup, sources: Sources) {
  const template = sources.templates.find(item => item.id === setup.templateId);
  const group = sources.groups.find(item => item.id === setup.groupId);
  const accounts = (group?.socialAccountIds ?? []).map(id => sources.accounts.find(account => account.id === id));
  if (!template || !group || group.unavailableCount === undefined || !accounts.length || accounts.some(account => account?.state !== 'connected')) return null;
  return { template, group, accounts: accounts as SocialAccount[] };
}

function sameSetup(a: PublishingSetup, b: PublishingSetup) {
  return a.id === b.id && a.name === b.name && a.templateId === b.templateId && a.groupId === b.groupId &&
    a.slots.length === b.slots.length &&
    a.slots.every((slot, index) => slot.weekday === b.slots[index]?.weekday && slot.time === b.slots[index]?.time);
}

type Start = { id: string; text: string; accounts: string[]; at: number | null };

export function PublishingSetups({ owner, zone, createNew }: {
  owner: string;
  zone: string;
  createNew: (id: string, text: string, stillHere: () => boolean, setup: { socialAccountIds: string[]; at: number | null }) => Promise<NewTemplateDraftResult>;
}) {
  const [open, setOpen] = useState(false);
  const prefs = usePublishingPreferences(owner, open);
  const [sources, setSources] = useState<Sources | null>(null);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [name, setName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [slots, setSlots] = useState<PostingSlot[]>([]);
  const [edit, setEdit] = useState<{ id: string; revision: number } | null>(null);
  const editingId = edit?.id ?? null;
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [removed, setRemoved] = useState<PublishingSetup | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [priorAttempt, setPriorAttempt] = useState<string | null>(null);
  const working = useRef(false);
  const mounted = useRef(false);
  const attempts = useRef(new Map<string, Start>());
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const belongs = () => mounted.current && currentAccount() === owner;
  const range = upcomingRange(dayOf(Date.now(), zone), zone);
  const upcoming = useCalendarRange(range.from, range.to);
  async function refreshSources() {
    setSources(null);
    setSourceFailed(false);
    try {
      const next = await readSources(owner);
      if (belongs()) setSources(next);
    } catch {
      if (belongs()) setSourceFailed(true);
    }
  }
  function resetForm() {
    setEdit(null);
    setName('');
    setTemplateId('');
    setGroupId('');
    setSlots([]);
  }
  function changeOpen(value: boolean) {
    if (working.current) return;
    prefs.reset();
    setOpen(value);
    setSelectedId(null);
    resetForm();
    setStatus('');
    setPriorAttempt(null);
    setRemoved(null);
    if (value) void refreshSources();
  }
  async function save(next: PublishingPreferences, done: (value: PublishingPreferences) => void) {
    if (working.current || !belongs()) return;
    working.current = true;
    setBusy(true);
    setStatus('');
    try {
      const saved = await savePublishingPreferences(owner, next);
      if (belongs()) {
        prefs.replace(saved);
        done(saved);
      }
    } catch (problem) {
      if (!belongs()) return;
      setStatus('Could not save this change. Try again.');
      if (problem instanceof ApiProblem && problem.status === 409) {
        setStatus('Your saved setups changed elsewhere. Review the latest setups and try again.');
        resetForm();
        await prefs.refresh();
      }
    } finally {
      working.current = false;
      if (belongs()) setBusy(false);
    }
  }
  async function start(setup: PublishingSetup) {
    if (working.current || !sources || !belongs()) return;
    const shown = resolveSetup(setup, sources);
    if (!shown) return;
    working.current = true;
    setBusy(true);
    setStatus('Preparing your new draft…');
    try {
      const [fresh, latest] = await Promise.all([readSources(owner), readPublishingPreferences(owner)]);
      if (!belongs()) return;
      const current = latest.setups.find(item => item.id === setup.id);
      const resolved = current ? resolveSetup(current, fresh) : null;
      const unchanged = current && resolved && sameSetup(current, setup) &&
        resolved.template.text === shown.template.text && resolved.group.name === shown.group.name &&
        resolved.group.unavailableCount === shown.group.unavailableCount &&
        JSON.stringify(resolved.group.socialAccountIds) === JSON.stringify(shown.group.socialAccountIds);
      if (!unchanged || !resolved) {
        setSources(fresh);
        prefs.replace(latest);
        setStatus('This setup changed. Review its latest template and accounts, then try again.');
        return;
      }
      let attempt = attempts.current.get(setup.id);
      const previous = attempt;
      // A lost response might already have created a draft with the old choices.
      if (attempt && (attempt.text !== resolved.template.text || JSON.stringify(attempt.accounts) !== JSON.stringify(resolved.group.socialAccountIds))) {
        setStatus('Your earlier draft is still unconfirmed. Check Drafts before opening this changed setup.');
        setPriorAttempt(setup.id);
        return;
      }
      if (!attempt) {
        const preferred = setup.slots.length ? setup.slots : latest.slots;
        const at = upcoming.status === 'ready' && upcoming.complete && !upcoming.stale ? nextPreferredTime(Date.now(), zone, takenTimes(upcoming.posts), preferred) : null;
        attempt = { id: newId(), text: resolved.template.text, accounts: resolved.group.socialAccountIds, at };
      }
      attempts.current.set(setup.id, attempt);
      const result = await createNew(attempt.id, attempt.text, belongs, { socialAccountIds: attempt.accounts, at: attempt.at });
      if (!belongs()) return;
      if (result === 'created') {
        attempts.current.delete(setup.id);
        prefs.reset();
        setOpen(false);
      } else if (result === 'unconfirmed') {
        setStatus('Could not confirm the new draft. Open this setup again to check the same draft.');
      } else if (result === 'save') {
        if (!previous) attempts.current.delete(setup.id);
        setStatus('Save your current draft and finish uploads before opening a setup.');
      } else {
        if (!previous || result === 'id_taken') attempts.current.delete(setup.id);
        setStatus(previous && result === 'refused' ? 'Your earlier draft is still unconfirmed. Check Drafts or try again.' : 'Could not open the setup. Check your template and account group, then try again.');
      }
    } catch {
      if (belongs()) setStatus('Could not check the setup. Try again.');
    } finally {
      working.current = false;
      if (belongs()) setBusy(false);
    }
  }

  const selected = prefs.value?.setups.find(setup => setup.id === selectedId);
  const selectedGroup = sources?.groups.find(group => group.id === selected?.groupId);
  const resolved = selected && sources ? resolveSetup(selected, sources) : null;
  const unavailable = resolved?.group.unavailableCount ?? 0;
  const ready = !!prefs.value && !!sources;
  const duplicate = prefs.value?.setups.some(setup => setup.id !== editingId && setup.name.toLowerCase() === name.trim().toLowerCase());
  const canSave = ready && !!name.trim() && !!templateId && !!groupId && !duplicate &&
    !!sources?.templates.some(item => item.id === templateId) && !!sources.groups.some(item => item.id === groupId && item.socialAccountIds.length);

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button className="mt-3 text-body text-ink-secondary max-sm:px-2 pointer-coarse:h-11" variant="ghost" size="sm"><Bookmark aria-hidden="true" className="@max-[22rem]/words:pointer-fine:hidden" />Posting setups</Button>
      </DialogTrigger>
      <DialogContent closeDisabled={busy} className="gap-4 max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 sm:max-w-xl sm:p-6">
        <div className="pr-7">
          <DialogTitle>Posting setups</DialogTitle>
          <DialogDescription className="mt-1">Combine your saved words, account group and preferred times. Open a setup whenever you want to prepare a new draft.</DialogDescription>
        </div>
        {!ready ? (sourceFailed || prefs.ready && !prefs.value) ? <Button variant="outline" onClick={() => { void refreshSources(); void prefs.refresh(); }}>Try loading setups again</Button> : <p role="status">Loading setups…</p> : <>
          {prefs.value?.setups.length ? <section className="grid gap-2" aria-label="Your posting setups">
            <h3 className="text-sm font-semibold">Your setups</h3>
            <ul className="grid gap-2">
              {prefs.value.setups.map(setup => <li key={setup.id} className="flex items-center gap-2 rounded-xl border p-2">
                <Button variant="ghost" className="min-w-0 flex-1 h-auto min-h-11 justify-start whitespace-normal text-left" disabled={busy} aria-pressed={selectedId === setup.id} onClick={() => setSelectedId(setup.id)}>{setup.name}</Button>
                <Button variant="ghost" disabled={busy} onClick={() => { setEdit({ id: setup.id, revision: prefs.value!.revision }); setName(setup.name); setTemplateId(setup.templateId); setGroupId(setup.groupId); setSlots(setup.slots); }}>Edit</Button>
                <Button variant="ghost" size="icon" disabled={busy} aria-label={`Remove ${setup.name}`} onClick={() => { const value = prefs.value!; void save({ ...value, setups: value.setups.filter(item => item.id !== setup.id) }, () => { setRemoved(setup); setStatus('Setup removed.'); setSelectedId(null); }); }}><Trash2 aria-hidden="true" /></Button>
              </li>)}
            </ul>
          </section> : <p className="text-sm text-ink-secondary">Create a setup for your weekly announcements or updates.</p>}
          {selected ? <section aria-label="Selected setup" className="grid gap-2 rounded-xl bg-muted/45 border p-3">
            <h3 className="font-semibold [overflow-wrap:anywhere]">{selected.name}</h3>
            {resolved ? <>
              <p className="text-sm"><strong>Template</strong> · {resolved.template.name}</p>
              <p className="max-h-24 overflow-y-auto whitespace-pre-wrap text-sm break-words">{resolved.template.text}</p>
              <p className="text-sm font-semibold">{resolved.group.name}</p>
              <ul className="text-sm grid gap-1">{resolved.accounts.map(account => <li key={account.id} className="break-words">{RULES[account.network].name} · {shownName(account)}</li>)}</ul>
              <p className="text-xs text-ink-secondary">{selected.slots.length ? slotSummary(selected.slots) : 'Uses your usual posting times'}</p>
              {unavailable > 0 ? <p id="setup-availability" className="text-sm text-not-posted-foreground">
                {unavailable === 1 ? '1 saved account is unavailable and will be left out.' : `${unavailable} saved accounts are unavailable and will be left out.`} Reconnect missing accounts to include them.
              </p> : null}
              <Button aria-describedby={unavailable > 0 ? 'setup-availability' : undefined} disabled={busy} onClick={() => void start(selected)}>
                {attempts.current.has(selected.id) ? 'Try opening draft again' : unavailable > 0 ? `Open with ${resolved.accounts.length} ${resolved.accounts.length === 1 ? 'account' : 'accounts'}` : 'Open new draft'}
              </Button>
              <p className="text-xs text-ink-secondary">Review the words, accounts and time before posting.</p>
            </> : selectedGroup && selectedGroup.unavailableCount === undefined ? <>
              <p className="text-sm text-not-posted-foreground">Builtiz could not check every saved account. Try loading this setup again.</p>
              <Button variant="outline" disabled={busy} onClick={() => void refreshSources()}>Try again</Button>
            </> : selectedGroup && !selectedGroup.socialAccountIds.length && (selectedGroup.unavailableCount ?? 0) > 0 ? (
              <p className="text-sm text-not-posted-foreground">All accounts in this group are unavailable. Reconnect an account or choose another group.</p>
            ) : <p className="text-sm text-not-posted-foreground">A template or account is unavailable. Edit this setup or reconnect the account.</p>}
          </section> : null}
          <section className="grid gap-3 border-t pt-4" aria-label={editingId ? 'Edit posting setup' : 'Create posting setup'}>
            <h3 className="text-sm font-semibold">{editingId ? 'Edit setup' : 'Create a setup'}</h3>
            {sources!.templates.length && sources!.groups.length ? <>
              <label className="grid gap-1 text-xs font-semibold">Setup name<Input value={name} onChange={e => setName(e.target.value)} maxLength={60} disabled={busy} placeholder="Weekly launch" /></label>
              <label className="grid gap-1 text-xs font-semibold">Template
                <NativeSelect disabled={busy} value={templateId} onChange={e => setTemplateId(e.target.value)} className="min-w-0">
                  <option value="">Choose a template</option>
                  {sources!.templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </NativeSelect>
              </label>
              <label className="grid gap-1 text-xs font-semibold">Account group
                <NativeSelect disabled={busy} value={groupId} onChange={e => setGroupId(e.target.value)} className="min-w-0">
                  <option value="">Choose accounts</option>
                  {sources!.groups.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                </NativeSelect>
              </label>
              <p className="text-xs font-semibold">Preferred times (optional)</p>
              <SlotFields slots={slots} setSlots={setSlots} busy={busy} />
              {duplicate ? <p className="text-xs text-not-posted-foreground">Choose a different name.</p> : null}
              <Button variant="outline" disabled={!canSave || busy || (!editingId && prefs.value!.setups.length >= 15)} onClick={() => {
                const value = prefs.value!;
                const item = { id: editingId ?? newId(), name: name.trim(), templateId, groupId, slots };
                void save({ ...value, revision: edit?.revision ?? value.revision, setups: [...value.setups.filter(setup => setup.id !== item.id), item] }, () => {
                  setStatus('Setup saved.');
                  setSelectedId(item.id);
                  resetForm();
                });
              }}>Save posting setup</Button>
            </> : <p className="text-sm text-ink-secondary">Save a template in Templates and name an account group in the editor first.</p>}
          </section>
        </>}
        {priorAttempt && !busy ? <Button variant="outline" onClick={() => {
          attempts.current.delete(priorAttempt);
          setPriorAttempt(null);
          setStatus('Choose the setup again to prepare a separate draft.');
        }}>I checked Drafts</Button> : null}
        {status ? <div role="status" className="text-sm flex flex-wrap items-center gap-2">{status}{removed && prefs.value && !busy && prefs.value.setups.length < 15 ? <Button variant="outline" onClick={() => {
          const value = prefs.value!;
          void save({ ...value, setups: [...value.setups, removed] }, () => { setRemoved(null); setStatus('Setup restored.'); });
        }}>Undo remove</Button> : null}</div> : null}
      </DialogContent>
    </Dialog>
  );
}
