'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, FolderOpen } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BIO_DESTINATIONS as choices } from '@/lib/site-bio-destinations';
import { EXAMPLE, promptFor, type Brief } from '@/lib/profile-copy';
import { BLANK, MAX_FILE, currentBio, readKit, saveKit, textFile, type Id, type Kit } from '@/lib/profile-kit';
import { NetworkIcon } from './network-icon';
import { H2_REFERENCE, STANDALONE_LINK } from './site-pieces';
import styles from './draft-example.module.css';

const start: Kit = { brief: BLANK, edits: {}, selected: ['bluesky', 'linkedin', 'instagram'], tone: '', language: '' };
const field = 'mt-1.5 block min-h-11 w-full rounded-lg border border-input-edge/60 bg-card px-3 py-2 text-lead font-normal placeholder:text-ink-secondary';
const quiet = 'min-h-11 border-input-edge/60 text-lead font-semibold';
const note = 'text-body leading-6 text-ink-secondary';

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: filename.endsWith('.json') ? 'application/json' : 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function CopyAction({ text, label, primary = false }: { text: string; label: string; primary?: boolean }) {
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

export function ProfileKit() {
  const [kit, setKit] = useState(start);
  const [active, setActive] = useState<Id>('bluesky');
  const [pending, setPending] = useState<Kit | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const readId = useRef(0);
  const sample = !Object.values(kit.brief).some(value => value.trim()) && !Object.keys(kit.edits).length;
  const hasWork = !sample || !!kit.tone || !!kit.language || kit.selected.join() !== start.selected.join();
  const selected = choices.filter(d => kit.selected.includes(d.id));
  const d = selected.find(item => item.id === active) ?? selected[0]!;
  const text = sample ? d.example : currentBio(kit, d);
  const count = Array.from(text).length;
  const custom = kit.edits[d.id] !== undefined;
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
    <section id="bios" aria-label="Write bios" className="ph-no-capture mt-6 min-w-0 scroll-mt-24 space-y-5">
      <div className="grid min-w-0 grid-cols-1 rounded-3xl bg-card shadow-card lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="min-w-0 space-y-5 p-5 sm:p-8">
          <h2 className={H2_REFERENCE}>What do you do?</h2>
          <label className="block text-lead font-semibold">Your description
            <textarea id="description" className={`${field} scroll-mt-36`} rows={3} maxLength={600} value={kit.brief.description} placeholder="I run free photo walks every Sunday." onChange={e => change('description', e.target.value)} />
          </label>
          <a href="#versions" className={`${STANDALONE_LINK} lg:hidden`}>See {sample ? 'examples' : 'my bios'} ↓</a>
          <label className="block text-lead font-semibold">Name or brand <span className={note}>(optional)</span>
            <input className={field} maxLength={200} value={kit.brief.name} placeholder={EXAMPLE.name} onChange={e => change('name', e.target.value)} />
          </label>
          <details>
            <summary className="cursor-pointer text-lead font-semibold">Add an audience, invitation or link</summary>
            {([['audience', 'Who it’s for', EXAMPLE.audience], ['action', 'What to do next', EXAMPLE.action], ['link', 'Link', 'https://example.com']] as const).map(([key, label, placeholder]) => (
              <label key={key} className="mt-3 block text-lead font-semibold">{label}
                <input className={field} maxLength={200} value={kit.brief[key]} placeholder={placeholder} onChange={e => change(key, e.target.value)} />
              </label>
            ))}
          </details>
          <fieldset className="min-w-0">
            <legend className="text-lead font-semibold">Choose networks</legend>
            <div className="mt-3 flex flex-wrap gap-2">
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
          </fieldset>
        </div>
        <div className={`${styles.paper} flex min-w-0 flex-col justify-center gap-4 rounded-b-3xl p-5 sm:p-8 lg:rounded-l-none lg:rounded-r-3xl`}>
          <h2 id="versions" className={`${H2_REFERENCE} scroll-mt-32`}>{sample ? 'Example bios' : 'Your bios'}</h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Choose a version to edit">
            {selected.map(item => (
              <button type="button" key={item.id} aria-pressed={item.id === d.id} onClick={() => setActive(item.id)}
                className={`flex min-h-11 items-center gap-2 rounded-full border-2 bg-card px-3 text-body font-semibold hover:underline ${item.id === d.id ? 'border-foreground' : 'border-transparent'}`}>
                <NetworkIcon network={item.id} className="size-5" />{item.name}
              </button>
            ))}
          </div>
          <div className="space-y-4 rounded-2xl bg-card p-4 shadow-card sm:p-6">
            <div className="flex items-center gap-3">
              <NetworkIcon network={d.id} className="size-7" />
              <label className="text-step font-semibold" htmlFor="version">{d.name} · {d.field}</label>
            </div>
            <p className={note}>{d.voice}</p>
            <textarea id="version" key={d.id} className={field} value={text} readOnly={sample} rows={5} maxLength={2500} aria-describedby="count" onChange={e => setKit({ ...kit, edits: { ...kit.edits, [d.id]: e.target.value } })} />
            <p className={note} id="count">{count} characters · Aim for {d.target} or fewer. {count > d.target && 'Try a shorter version.'}</p>
            {custom && <p className={note}>This edit stays when you change your description. <button type="button" className="font-semibold underline" onClick={() => {
              const edits = { ...kit.edits };
              delete edits[d.id];
              setKit({ ...kit, edits });
            }}>Use the suggested version</button></p>}
            <div data-main="">
              {sample ? <Button asChild className={quiet}><a href="#description">Write my own bio</a></Button> :
                <CopyAction key={d.id + ':' + text} primary text={text} label={`Copy ${d.name} text`} />}
            </div>
            <p className={note}>{d.guide}</p>
          </div>
          {sample && <p className={note}>Try a description in your own words. The examples will switch to your text.</p>}
        </div>
      </div>
      <details className="rounded-2xl bg-card p-5 shadow-card sm:p-6">
        <summary className="cursor-pointer text-title font-semibold">Want another tone or language? Use your AI assistant</summary>
        <p className={`mt-3 ${note}`}>Paste this prompt into your AI chat to write fresh bios from your details, including any link. It leaves out edits to individual bios. To use your edits, copy the bio itself. Review the text before sharing.</p>
        <div className="my-4 grid gap-4 sm:grid-cols-2">
          {(['tone', 'language'] as const).map(key => <label key={key} className="text-lead font-semibold">{key === 'tone' ? 'Tone' : 'Language by network'}
            <input className={field} maxLength={80} placeholder={key === 'tone' ? 'Warm and direct' : 'Spanish for Instagram, English for the rest'} value={kit[key]} onChange={e => setKit({ ...kit, [key]: e.target.value })} />
          </label>)}
        </div>
        {sample ? <p className={note}>Enter a description first to create your prompt.</p> : <><textarea aria-label="Prompt for your assistant" className={`${field} mb-4`} readOnly value={prompt} rows={5} />
        <CopyAction key={prompt} text={prompt} label="Copy prompt" /></>}
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Button className={quiet} variant="outline" disabled={sample} onClick={() => download('bios.txt', textFile(kit))}><Download aria-hidden />Download bios</Button>
        <Button className={quiet} variant="outline" disabled={!hasWork} onClick={() => download('profile-kit.json', saveKit(kit))}><Download aria-hidden />Save kit</Button>
        <Button className={quiet} variant="outline" onClick={() => input.current?.click()}><FolderOpen aria-hidden />Open kit</Button>
        <input ref={input} type="file" hidden accept=".json" aria-label="Choose a saved kit" onChange={e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void open(file);
        }} />
        {hasWork && <button type="button" className={STANDALONE_LINK} onClick={reset}>Start over</button>}
      </div>
      {pending && <div role="group" aria-label="Confirm replacement" className="flex flex-wrap items-center gap-3">
        <p role="alert">{pending === start ? 'Start over?' : 'Open this kit?'} This replaces your text and choices. Save your current kit first to keep it.</p>
        <Button variant="outline" className={quiet} onClick={() => replace(pending)}>{pending === start ? 'Clear text and choices' : 'Replace'}</Button>
        <Button variant="outline" className={quiet} onClick={() => setPending(null)}>Cancel</Button>
      </div>}
      <p role="status" className="empty:hidden">{error}</p>
      <p className={note}>Save your kit before leaving. The file keeps your details, choices and edits on this device. Download pictures separately.</p>
    </section>
  );
}
