'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, CalendarClock, RotateCcw, PenLine } from 'lucide-react';
import { RULES, type Network } from '@builtiz/connectors/rules';
import { FlightArt } from '@/components/flight-art';
import { NetworkIcon } from '@/components/site/network-icon';
import { DEMO_TEXT_MAX } from '@/lib/site-demo';
import { SAMPLE_TIMES } from '@/lib/site-demo-schedule';
import { estimateLink, hasPreviewWork, readPreview } from '@/lib/site-preview';
import { choices, resetVersion, resumeTrial, startTrial, stories, tailorTrial, toggleTrial, trialPosts, type Trial } from '@/lib/publishing-demo';
import { copyVersions } from '@/lib/demo-transfer';
import css from './publishing-demo.module.css';

const steps = ['Draft', 'Tailor', 'Review', 'Schedule', 'Delivery'];
const titles = ['What’s the news?', 'Make each version yours', 'Check the words and time', 'On the sample calendar', 'Check each delivery'];
const actions = ['Tailor posts', 'Preview posts', 'Simulate scheduling', 'Show sample results'];
const scenes = ['draft', 'draft', 'calendar', 'calendar', 'delivered'] as const;

export function PublishingDemo({ appUrl }: { appUrl?: string | null }) {
  const [copied, setCopied] = useState<'done' | 'manual'>();
  const [ready, setReady] = useState(false);
  const [prior, setPrior] = useState<Trial>();
  const [trial, setTrial] = useState(() => startTrial());
  const [kept, setKept] = useState<Trial>();
  const [step, setStep] = useState(0);
  const [active, setActive] = useState<Network>();
  const [found, setFound] = useState<'yes' | 'unsure'>();
  const heading = useRef<HTMLHeadingElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const preview = readPreview();
    if (preview && new URLSearchParams(window.location.search).get('from') === 'editor') {
      setTrial(resumeTrial(preview));
    } else if (preview && hasPreviewWork()) {
      setPrior(resumeTrial(preview));
    }
    setReady(true);
  }, []);

  const posts = trialPosts(trial);
  const selected = posts.find(post => post.network === active) ?? posts[0];
  const blocked = posts.find(post => post.problem || post.needsReview);
  const story = stories.find(item => item.id === trial.story);
  const issue = posts.length > 1 ? posts.at(-1)?.network : undefined;
  const disabled = !posts.length || !trial.source.trim() || (step > 0 && !!blocked);
  const first = posts[0];
  const second = posts[1];
  const plan = posts.length === 2 && first && second ? estimateLink(first.network, second.network) : '/pricing#plans';

  function go(next: number) {
    setCopied(undefined);
    setStep(next);
    setFound(undefined);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: 'start' });
    });
  }

  function swap(next: Trial) {
    if (!story || Object.keys(trial.versions).length) setKept(trial);
    setTrial(next);
    setActive(undefined);
  }

  if (!choices.length) return null;
  return (
    <section className={`${css.frame} ph-no-capture`} id="demo" ref={panel} aria-labelledby="trial-title">
      <div className={css.top}>
        <span className={css.label}>Interactive demo</span>
        <span>Step {step + 1} of {steps.length}</span>
      </div>
      <ol className={css.rail} aria-label="Demo progress">
        {steps.map((label, index) => (
          <li key={label} aria-current={step === index ? 'step' : undefined} data-past={index < step}>
            {label}
          </li>
        ))}
      </ol>
      <h2 tabIndex={-1} ref={heading} id="trial-title">{titles[step]}</h2>
      <p className={css.notice}>Demo only. Nothing is saved or sent.</p>
      <noscript><p>Enable JavaScript to try the demo, or <a href="#workspace-tour" className={css.link}>explore the screenshots</a>.</p></noscript>
      <div className={css.body} hidden={!ready}>
        {step === 0 ? <>
          <div>
            <label className={css.title} htmlFor="trial-source">Main post</label>
            <textarea id="trial-source" className={css.input} value={trial.source} rows={3} maxLength={DEMO_TEXT_MAX} autoComplete="off" dir="auto"
              onChange={event => setTrial({ ...trial, source: event.target.value, story: 'own' })} />
            <label className={css.small}>
              <span className="max-sm:sr-only">Example story</span>
              <select value={trial.story} onChange={event => {
                const next = stories.find(item => item.id === event.target.value);
                if (next) swap(startTrial(next.id));
              }}>
                {!story ? <option value="own">My words</option> : null}
                {stories.map(item => <option value={item.id} key={item.id}>{item.name} · {item.label}</option>)}
              </select>
            </label>
            <div className={css.buttons}>
              {story ? <button type="button" className={css.link} onClick={() => {
                swap({ ...trial, story: 'own', source: '', versions: {} });
                document.getElementById('trial-source')?.focus();
              }}><PenLine size={16} aria-hidden="true" /> Write my own</button> : null}
              {prior ? <button type="button" className={css.link} onClick={() => { swap(prior); setPrior(undefined); }}>Use my homepage draft</button> : null}
              {kept ? <button type="button" className={css.link} onClick={() => { setKept(undefined); swap(kept); }}>Restore previous draft</button> : null}
            </div>
          </div>
          <div>
            <h3>Where should it go?</h3>
            <div className={css.targets} role="group" aria-label="Sample accounts">
              {choices.map(network => {
                const chosen = trial.networks.includes(network);
                return <button key={network} type="button" aria-pressed={chosen} onClick={() => setTrial(toggleTrial(trial, network))}>
                  <NetworkIcon network={network} className="size-6 shrink-0" />
                  {RULES[network].name}
                  {chosen ? <Check className="ml-auto size-4 shrink-0" aria-hidden="true" /> : null}
                </button>;
              })}
            </div>
            <p className={css.small} role="status">{posts.length ? `${posts.length} selected.` : 'Select at least one network.'} {choices.includes('x') ? 'X requires a paid plan.' : ''}</p>
          </div>
        </> : null}
        {step === 1 && selected ? <>
          <div>
            <h3>Choose a version</h3>
            <div className={css.versions} role="group" aria-label="Choose a version">
              {posts.map(post => (
                <button key={post.network} type="button" aria-pressed={selected.network === post.network} onClick={() => setActive(post.network)}>
                  <NetworkIcon network={post.network} className="size-6 shrink-0" />
                  {post.name}
                  <span>{post.problem ? 'Fix text' : post.needsReview ? 'Review' : post.sample ? 'Example' : post.own && post.text !== trial.source ? 'Edited' : 'Original'}</span>
                </button>
              ))}
            </div>
            <details className={css.detail}><summary>Read the main post</summary><p dir="auto">{trial.source}</p></details>
          </div>
          <div>
            <label className={css.title} htmlFor="trial-version">{selected.name} version</label>
            <textarea id="trial-version" className={css.input} value={selected.text} dir="auto" maxLength={DEMO_TEXT_MAX} autoComplete="off" rows={4}
              onChange={event => setTrial(tailorTrial(trial, selected.network, event.target.value))} />
            <p className={css.small} role="status">{selected.problem || selected.note.detail}{selected.network === 'mastodon' ? ' · Your Mastodon account may have a different limit.' : ''}</p>
            {selected.needsReview ? <p className={css.warning}>Your main post changed. Check this version before keeping it.</p> : null}
            <div className={css.buttons}>
              {selected.needsReview ? <button type="button" className={css.link} onClick={() => setTrial(tailorTrial(trial, selected.network, selected.text, false))}>Keep this version</button> : null}
              {selected.text !== trial.source || selected.needsReview ? <button type="button" className={css.link} onClick={() => setTrial(tailorTrial(trial, selected.network, trial.source, false))}>Use main post</button> : null}
              {trial.versions[selected.network] !== undefined && story ? <button type="button" className={css.link} onClick={() => setTrial(resetVersion(trial, selected.network))}>Restore example</button> : null}
            </div>
            <p className={css.small}>{story ? 'Examples are prewritten. ' : ''}Your edits here affect only {selected.name}.</p>
          </div>
        </> : null}
        {step >= 2 ? <>
          <div>
            <h3 className={css.time}><CalendarClock aria-hidden="true" size={22} /> Tuesday · Pacific time</h3>
            {step === 2 ? <div className={css.buttons} role="group" aria-label="Sample posting time">
              {SAMPLE_TIMES.map(time => <button key={time} aria-pressed={time === trial.time} type="button" onClick={() => setTrial({ ...trial, time })}>{time}</button>)}
            </div> : <p className={css.big}>{trial.time}</p>}
            {step === 4 && issue ? (
              <div className={css.check}>
                <h3>Did it appear on {RULES[issue].name}?</h3>
                <p>In this example, confirmation is late. Check the account before sending another copy.</p>
                <div className={css.buttons}>
                  <button type="button" aria-pressed={found === 'yes'} onClick={() => setFound('yes')}>I found it</button>
                  <button type="button" aria-pressed={found === 'unsure'} onClick={() => setFound('unsure')}>Still unsure</button>
                </div>
                <p role="status">{found === 'yes' ? 'Leave the post in place. No need to send it again.' : found === 'unsure' ? <>Wait for confirmation. If the result stays unclear, <Link className={css.link} href="/support#before-writing">get help</Link>.</> : null}</p>
              </div>
            ) : (
              <div className={css.explain}>
                <p>{step === 2 ? 'Read each version and pick a time for this sample week.' : step === 3 ? 'Scheduled in the demo. You can still change the time or the words before posting starts.' : 'The sample post reached its destination. In Builtiz, check delivery for each account separately.'}</p>
                <FlightArt scene={scenes[step]!} className={css.art} />
              </div>
            )}
          </div>
          <div className={css.posts}>
            {posts.map(post => (
              <div className={css.post} key={post.network}>
                <h3><NetworkIcon network={post.network} className="size-6 shrink-0" />{post.name}
                  {step === 2 ? <button type="button" className={css.link} aria-label={`Edit ${post.name}`} onClick={() => { setActive(post.network); go(1); }}>Edit</button> :
                    <span data-issue={step === 4 && issue === post.network}>{step === 3 ? 'Scheduled' : issue !== post.network ? 'Posted' : found === 'yes' ? 'Found by you' : 'Check delivery'}</span>}
                </h3>
                <p dir="auto">{post.text}</p>
              </div>
            ))}
          </div>
        </> : null}
      </div>
      {ready && step === 4 && <div className={css.keep}>
        <div>
          <strong>Keep your work</strong>
          <p className={css.small} role="status">{copied === 'done' ? 'Copied. Paste in the editor to save a draft.' : 'Take the words with you. Your sample accounts and times stay here.'}</p>
        </div>
        <button type="button" className={css.link} onClick={async () => {
          try {
            await navigator.clipboard.writeText(copyVersions(trial.source, posts));
            setCopied('done');
          } catch { setCopied('manual'); }
        }}>{copied === 'done' ? 'Copy again' : 'Copy all versions'}</button>
        {copied === 'manual' && <label className="w-full">Select and copy the full text
          <textarea className="block w-full rounded-lg border p-2" rows={4} readOnly value={copyVersions(trial.source, posts)} onFocus={event => event.currentTarget.select()} />
        </label>}
        {copied && appUrl && <a className={css.link} href={appUrl + '/drafts/new?from=demo'} target="_blank" rel="noopener noreferrer">Open Builtiz to paste <ArrowRight aria-hidden="true" size={16} /></a>}
      </div>}
      {ready && <div className={css.footer}>
        {step > 0 && <button type="button" className={css.back} onClick={() => go(step === 4 ? 0 : step - 1)}>
          {step === 4 ? <RotateCcw aria-hidden="true" size={17} /> : <ArrowLeft aria-hidden="true" size={17} />}
          {step === 4 ? 'Edit this draft' : step === 3 ? 'Change time' : 'Back'}
        </button>}
        {step === 1 && blocked ? <button type="button" className={css.link} onClick={() => { setActive(blocked.network); document.getElementById('trial-version')?.focus(); }}>Check {blocked.name} first</button> : null}
        {step === 4 ? <>
          <button type="button" className={css.link} onClick={() => { swap(startTrial()); go(0); }}>Start again</button>
          <Link href={plan} className={css.next}>Compare plans <ArrowRight aria-hidden="true" size={18} /></Link>
        </> : <button type="button" className={css.next} disabled={disabled} onClick={() => go(step + 1)}>{actions[step]} <ArrowRight size={18} aria-hidden="true" /></button>}
      </div>}
    </section>
  );
}
