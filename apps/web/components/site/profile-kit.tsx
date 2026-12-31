'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowDown, Check, Copy, Download, Eye, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BIO_DESTINATIONS as choices } from '@/lib/site-bio-destinations';
import { lengthNote } from '@/lib/profile-length';
import { EXAMPLE, promptFor, type Brief } from '@/lib/profile-copy';
import { BLANK, MAX_FILE, currentBio, profileKitEntryKey, profileKitFromEntry, readKit, rememberProfileKit, saveKit, textFile, type Id, type Kit } from '@/lib/profile-kit';
import { ProfileImages } from './profile-images';
import { NetworkIcon } from './network-icon';
import { STANDALONE_LINK } from './site-pieces';
import styles from './draft-example.module.css';

const start: Kit = { brief: BLANK, edits: {}, selected: ['bluesky', 'linkedin', 'instagram'], tone: '', language: '' };
const field = 'mt-1.5 block min-h-11 w-full rounded-lg border border-input-edge/60 bg-card px-3 py-2 text-title font-normal placeholder:text-ink-secondary';
const quiet = 'min-h-11 border-input-edge/60 text-lead font-semibold';
const disclosure = 'cursor-pointer py-3 text-lead font-semibold hover:underline';
const note = 'text-body leading-6 text-ink-secondary';

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: filename.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function CopyAction({ text, label, primary = false, onCopy }: { text: string; label: string; primary?: boolean; onCopy?: () => void }) {
  const [result, setResult] = useState('');
  const timer = useRef<number | undefined>(undefined);
  const attempts = useRef(0);
  useEffect(() => () => {
    attempts.current++;
    window.clearTimeout(timer.current);
  }, []);
  async function copy() {
    const attempt = ++attempts.current;
    try {
      await navigator.clipboard.writeText(text);
      if (attempt !== attempts.current) return;
      setResult('Copied');
      onCopy?.();
    } catch {
      if (attempt !== attempts.current) return;
      setResult('Select the text to copy it.');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setResult(''), 2400);
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant={primary ? 'default' : 'outline'} disabled={!text.trim()} className={quiet} onClick={copy}>
        {result === 'Copied' ? <Check aria-hidden /> : <Copy aria-hidden />}{label}
      </Button>
      <span role="status" className="text-body">{result}</span>
    </div>
  );
}

const subscribe = () => () => {};
const ready = () => true;
const loading = () => false;

export function ProfileKit() {
  const [copiedBio, setCopiedBio] = useState(false);
  // A paste before hydration would leave the sample showing next to the visitor's own words.
  const interactive = useSyncExternalStore(subscribe, ready, loading);
  const [kit, setKit] = useState(start);
  const [active, setActive] = useState<Id>('bluesky');
  const [pending, setPending] = useState<Kit | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const [hasPicture, setHasPicture] = useState(false);
  const [pictureSession, setPictureSession] = useState(0);
  const readId = useRef(0);
  const [historyReady, setHistoryReady] = useState(false);
  const entryKey = useRef<string | null>(null);
  const resolveEntryKey = useCallback(() => {
    const navigationKey = (window as Window & { navigation?: { currentEntry?: { key?: unknown } } }).navigation?.currentEntry?.key;
    const key = profileKitEntryKey({
      state: window.history.state,
      navigationKey,
      currentKey: entryKey.current,
      url: window.location.href,
      createKey: () => {
        // getRandomValues also works on origins where randomUUID is unavailable.
        try {
          return Array.from(window.crypto.getRandomValues(new Uint32Array(4)), word =>
            word.toString(16).padStart(8, '0')).join('');
        } catch {
          // An opaque entry identifier does not grant access or carry any visitor text.
          return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
        }
      },
      replaceState: state => window.history.replaceState(state, ''),
    });
    entryKey.current = key;
    return key;
  }, []);
  useLayoutEffect(() => {
    const saved = profileKitFromEntry(resolveEntryKey());
    if (saved) {
      setKit(saved.kit);
      setActive(saved.active);
    }
    setHistoryReady(true);
  }, [resolveEntryKey]);
  useLayoutEffect(() => {
    if (!historyReady) return;
    rememberProfileKit(resolveEntryKey(), kit, active);
  }, [historyReady, kit, active, resolveEntryKey]);
  useEffect(() => {
    if (!historyReady) return;
    // A native fragment creates an entry without the router state. Back from
    // another page then changes the URL but leaves that page on screen.
    const page = window.location.pathname;
    const routeState = window.history.state;
    const saveHashEntry = () => {
      if (window.location.pathname !== page) return;
      if (window.history.state === null && routeState) {
        try {
          window.history.replaceState(routeState, '');
        } catch {
          // Keep the in-memory draft even if this browser denies history writes.
        }
      }
      rememberProfileKit(resolveEntryKey(), kit, active);
    };
    window.addEventListener('hashchange', saveHashEntry);
    return () => window.removeEventListener('hashchange', saveHashEntry);
  }, [historyReady, kit, active, resolveEntryKey]);
  const enabled = interactive && historyReady;
  const sample = !Object.values(kit.brief).some(value => value.trim()) && !Object.keys(kit.edits).length;
  const hasWork = !sample || !!kit.tone || !!kit.language || kit.selected.join() !== start.selected.join();
  const selected = choices.filter(d => kit.selected.includes(d.id));
  const d = selected.find(item => item.id === active) ?? selected[0]!;
  const text = sample ? d.example : currentBio(kit, d);
  const link = kit.brief.link.trim();
  const custom = kit.edits[d.id] !== undefined;
  const sameText = !sample && !custom && !!text && selected.length > 1 && selected.every(item => currentBio(kit, item) === text);
  const prompt = sample ? '' : promptFor(kit.brief, selected, kit.tone, kit.language);
  function change(key: keyof Brief, value: string) {
    setKit({ ...kit, brief: { ...kit.brief, [key]: value } });
  }
  function toggle(id: Id) {
    const on = kit.selected.includes(id);
    if (on && selected.length === 1) return;
    const next = on ? kit.selected.filter(item => item !== id) : [...kit.selected, id];
    setKit({ ...kit, selected: next });
    if (!on || id === d.id) setActive(on ? next[0]! : id);
  }
  function replace(next: Kit) {
    readId.current++;
    // Remounting the picker releases the previous bitmap and cancels any decode in progress.
    setPictureSession(value => value + 1);
    setHasPicture(false);
    setKit(next);
    setActive(next.selected[0]!);
    setPending(null);
    setError('');
  }
  function reset() {
    readId.current++;
    setError('');
    setPending(start);
  }
  async function open(file: File) {
    const id = ++readId.current;
    setPending(null);
    setError('');
    const value = file.size <= MAX_FILE ? await file.text().then(readKit).catch(() => null) : null;
    if (id !== readId.current) return;
    if (!value) setError('Choose a Profile Kit file saved here. It ends in .json.');
    else setPending(value);
  }
  return (
    <div className="space-y-12 sm:space-y-16">
    <section id="bios" aria-label="Write bios" className="ph-no-capture mt-2 min-w-0 scroll-mt-24 space-y-5">
      <div className="grid min-w-0 grid-cols-1 rounded-3xl bg-card shadow-card lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 p-4 sm:p-7">
          <h2 className="text-step font-semibold"><label htmlFor="description">Your description</label></h2>
          <textarea id="description" dir="auto" disabled={!enabled} className={`${field} scroll-mt-36`} rows={3} maxLength={600} value={kit.brief.description} placeholder="I run free photo walks every Sunday." onChange={e => change('description', e.target.value)} />
          <div className="my-3 lg:hidden">
            <Button asChild variant="outline" className={`${quiet} w-full`}>
              <a href="#versions">{sample ? 'See example bios' : 'See my bios'}<ArrowDown aria-hidden className="size-4" /></a>
            </Button>
          </div>
          <details ref={details} className="border-t border-input-edge/40 lg:mt-4">
            <summary className={disclosure}>{kit.brief.name || kit.brief.audience || kit.brief.action || kit.brief.link ? 'Edit your details' : 'Add details (optional)'}</summary>
            <label className="block text-lead font-semibold">Name or brand
              <input ref={nameInput} disabled={!enabled} className={`${field} scroll-mt-28`} maxLength={200} value={kit.brief.name} placeholder={EXAMPLE.name} onChange={e => change('name', e.target.value)} />
            </label>
            {([['audience', 'Who it’s for', EXAMPLE.audience], ['action', 'What to do next', EXAMPLE.action], ['link', 'Link', 'https://example.com']] as const).map(([key, label, placeholder]) => (
              <label key={key} className="mt-3 block text-lead font-semibold">{label}
                <input disabled={!enabled} className={field} maxLength={200} value={kit.brief[key]} placeholder={placeholder} onChange={e => change(key, e.target.value)} />
              </label>
            ))}
          </details>
          <details className="border-t border-input-edge/40">
            <summary className={disclosure}>Choose networks · {selected.length} of {choices.length}</summary>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Choose networks">
              {choices.map(item => {
                const on = kit.selected.includes(item.id);
                return <button key={item.id} type="button" aria-pressed={on} aria-disabled={on && selected.length === 1} onClick={() => toggle(item.id)}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-xl border px-3 text-body font-semibold hover:underline ${on ? 'border-foreground bg-background' : 'border-input-edge/60'}`}>
                  <NetworkIcon network={item.id} className="size-5" />{item.name}{on && <Check className="size-4" aria-hidden />}
                </button>;
              })}
            </div>
            <button type="button" className={STANDALONE_LINK} onClick={() => setKit({ ...kit, selected: selected.length === choices.length ? [d.id] : choices.map(item => item.id) })}>
              {selected.length === choices.length ? `Keep only ${d.name}` : `Select all ${choices.length}`}
            </button>
            <p className={note}>You can write a bio here even if Builtiz can’t post to that network.</p>
          </details>
        </div>
        <div className={`${styles.paper} flex min-w-0 flex-col gap-3 rounded-b-3xl p-4 sm:p-7 lg:rounded-l-none lg:rounded-r-3xl`}>
          <h2 id="versions" tabIndex={-1} aria-live="polite" className="scroll-mt-3 text-step font-semibold">{sample ? 'Example bios' : 'Your bios'}</h2>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Choose a version to edit">
            {selected.map(item => (
              <button type="button" key={item.id} aria-pressed={item.id === d.id} onClick={() => setActive(item.id)}
                className={`flex min-h-11 items-center gap-1.5 rounded-full border-2 bg-card px-2 text-body font-semibold hover:underline sm:px-3 ${item.id === d.id ? 'border-foreground' : 'border-transparent'}`}>
                <NetworkIcon network={item.id} className="size-5 shrink-0" />{item.name}
              </button>
            ))}
          </div>
          <div className="space-y-3 rounded-2xl bg-card p-4 shadow-card sm:p-5">
            <div className="flex items-center gap-3">
              <NetworkIcon network={d.id} className="size-7" />
              <label className="text-step font-semibold" htmlFor="version">{d.name} · {d.field}</label>
            </div>
            <textarea id="version" dir="auto" key={d.id} className={field} value={text} readOnly={sample} rows={4} maxLength={2500} aria-describedby="count" onChange={e => setKit({ ...kit, edits: { ...kit.edits, [d.id]: e.target.value } })} />
            <p className={note} id="count">{lengthNote(d.id, text)}</p>
            {custom && <p className={note}>This edit stays when you change your description. <button type="button" className="min-h-11 font-semibold underline" onClick={() => {
              const edits = { ...kit.edits };
              delete edits[d.id];
              setKit({ ...kit, edits });
            }}>Use the suggested version</button></p>}
            <div data-main="" className="flex flex-wrap items-center gap-2">
              {sample ? <Button asChild className={quiet}><a href="#description">Write my own bio</a></Button> :
                <CopyAction key={d.id + ':' + text} primary text={text} label={`Copy ${d.name} text`} onCopy={() => setCopiedBio(true)} />}
              <Button asChild variant="outline" className={quiet}>
                <a href="#pictures"><Eye aria-hidden />Preview profile</a>
              </Button>
            </div>
            {link && ['x', 'bluesky', 'mastodon', 'instagram', 'threads', 'linkedin'].includes(d.id) && (
              <div className="grid gap-2 border-t border-input-edge/40 pt-3">
                <p className={note}>{d.id === 'mastodon' ? 'Add a Website field to your profile.' :
                  d.id === 'linkedin' ? 'Add this website under Contact info.' :
                  d.id === 'x' ? 'Paste this into Website.' : 'Add this under Links if your profile has it.'}</p>
                <p className="break-all text-body">{link}</p>
                <CopyAction key={d.id + ':' + link} text={link} label="Copy link" />
              </div>
            )}
            {copiedBio && !sample ? (
              <a href="/#write" className={STANDALONE_LINK}>Preview your next social post</a>
            ) : null}
            {sameText && <p className={note}>These bios match. Edit this one to give {d.name} its own version.</p>}
            <details className="border-t border-input-edge/40">
              <summary className={disclosure}>Tips for {d.name}</summary>
              <p className={note}>{d.voice}</p>
              <p className={`mt-2 ${note}`}>{d.guide}</p>
            </details>
          </div>
        </div>
      </div>
      <details className="rounded-2xl bg-card p-5 shadow-card sm:p-6">
        <summary className="cursor-pointer text-title font-semibold">Want another tone or language? Use your AI assistant</summary>
        <p className={`mt-3 ${note}`}>This prompt uses your details, including any link. It leaves out edits to individual bios. To use your edits, copy the bio itself. Review before pasting into your AI chat.</p>
        <div className="my-4 grid gap-4 sm:grid-cols-2">
          {(['tone', 'language'] as const).map(key => <label key={key} className="text-lead font-semibold">{key === 'tone' ? 'Tone' : 'Language by network'}
            <input disabled={!enabled} className={field} maxLength={80} placeholder={key === 'tone' ? 'Warm and direct' : 'X in French, rest in English'} value={kit[key]} onChange={e => setKit({ ...kit, [key]: e.target.value })} />
          </label>)}
        </div>
        {sample ? <p className={note}>Enter a description first to create your prompt.</p> : <><textarea aria-label="Prompt for your assistant" className={`${field} mb-4`} readOnly value={prompt} rows={5} />
        <CopyAction key={prompt} text={prompt} label="Copy prompt" /></>}
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Button className={quiet} variant="outline" disabled={sample} onClick={() => download('bios.txt', textFile(kit))}><Download aria-hidden />Download bios</Button>
        <Button className={quiet} variant="outline" disabled={!hasWork} onClick={() => download('profile-kit.json', saveKit(kit))}><Download aria-hidden />Save kit</Button>
        <Button className={quiet} variant="outline" disabled={!enabled} onClick={() => input.current?.click()}><FolderOpen aria-hidden />Open kit</Button>
        <input ref={input} type="file" hidden accept=".json" aria-label="Choose a saved kit" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void open(file);
        }} />
        {(hasWork || hasPicture) && <button type="button" className={STANDALONE_LINK} onClick={reset}>Start over</button>}
      </div>
      {pending && <div role="group" aria-label="Confirm replacement" className="flex flex-wrap items-center gap-3">
        <p role="alert">{pending === start ? 'Start over?' : 'Open this kit?'} This replaces your text and choices.{hasPicture && ' It also removes your picture.'} Save anything you want to keep first.</p>
        <Button variant="outline" className={quiet} onClick={() => replace(pending)}>{pending === start ? (hasPicture ? 'Clear kit and picture' : 'Clear text and choices') : 'Replace'}</Button>
        <Button variant="outline" className={quiet} onClick={() => setPending(null)}>Cancel</Button>
      </div>}
      <p role="status" className="empty:hidden">{error}</p>
      <p className={note}>Choose Save kit to keep your details and edits in a file. Download pictures separately.</p>
    </section>
    <ProfileImages key={pictureSession} network={d} networks={selected} onNetwork={setActive}
      name={sample ? EXAMPLE.name : kit.brief.name.trim()} text={text} sample={sample}
      onPicture={setHasPicture} onName={() => {
        if (details.current) details.current.open = true;
        nameInput.current?.focus({ preventScroll: true });
        nameInput.current?.scrollIntoView({ block: 'center' });
      }} />
    </div>
  );
}
