'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Check, Copy, MessageCircle } from 'lucide-react';
import type { AssistantStorySample } from '@/lib/site-assistant-stories';
import { preferred, type ExampleNetwork } from '@/lib/site-story-drafts';
import { NetworkIcon } from '@/components/network-mark';
import { Button } from '@/components/ui/button';
import type { liveNetworks } from '@/lib/site-claims';
import { AssistantLogo } from '@/components/assistant-logo';
import { ExampleAssistant } from './pair-preview';
import { useDraftSelection } from './draft-selection';
import styles from './story-example.module.css';

export type StoryNetwork = ReturnType<typeof liveNetworks>[number];
export type StoryAssistant = { id: string; name: string };
export type StoryContentProps = {
  assistant?: StoryAssistant;
  networks: StoryNetwork[];
  paidAvailable: boolean;
};

const subscribeToHash = (listener: () => void) => {
  window.addEventListener('hashchange', listener);
  return () => window.removeEventListener('hashchange', listener);
};
const browserHash = () => window.location.hash;
const serverHash = () => '';
const subscribe = () => () => {};
const ready = () => true;
const pending = () => false;

export function StoryCopy({ text, what, label = 'Copy' }: { text: string; what: string; label?: string }) {
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const [state, setState] = useState<'copied' | 'unavailable' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => clearTimeout(timer.current ?? undefined), []);
  async function copy() {
    clearTimeout(timer.current ?? undefined);
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
      timer.current = setTimeout(() => setState(null), 2000);
    } catch {
      setState('unavailable');
    }
  }
  return (
    <span className={styles.copyControl}>
      <Button type="button" variant="outline" disabled={!interactive} onClick={() => void copy()} className={styles.copy}>
        {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        {state === 'copied' ? 'Copied' : label}
        <span className="sr-only"> {what}</span>
      </Button>
      <span role="status" className={state === 'unavailable' ? styles.copyError : 'sr-only'}>
        {state === 'copied' ? 'Copied.' : state === 'unavailable' ? 'Select the text and copy it yourself.' : ''}
      </span>
    </span>
  );
}

export function StoryExamplePanel({ assistant: original, networks, paidAvailable, sample: fallback }: StoryContentProps & { sample: Pick<AssistantStorySample, 'idea' | 'drafts'> }) {
  const [saveRequest, setSaveRequest] = useState(false);
  const pair = useDraftSelection();
  const directory = !original && Boolean(pair?.client);
  const assistant = pair?.client ?? original;
  const sample = pair?.client?.sample ?? fallback;
  const choices = preferred.flatMap((network) => {
    const live = networks.find((item) => item.network === network);
    return live ? [{ ...live, network }] : [];
  });
  const hash = useSyncExternalStore(subscribeToHash, browserHash, serverHash);
  const interactive = useSyncExternalStore(subscribe, ready, pending);
  const selected = choices.find(({ network }) => hash === `#draft-${network}`) ?? choices.find(one => one.network === pair?.network?.id) ?? choices[0];
  if (!selected) return null;
  const draft = sample.drafts[selected.network];
  const destination = saveRequest
    ? 'Save one draft in Builtiz for my review. Leave the accounts unselected.'
    : 'Keep it in this chat. Don’t save it.';
  const prompt = `${sample.idea} Write a draft for ${selected.name}. ${destination} Don’t schedule or post.`;
  const href = `/networks/${selected.network}${assistant ? `?assistant=${encodeURIComponent(assistant.id)}` : ''}`;
  function choose(network: ExampleNetwork) {
    pair?.chooseNetwork(network);
    if (window.location.hash === `#draft-${network}`) return;
    window.history.replaceState(window.history.state, '', `#draft-${network}`);
    window.dispatchEvent(new Event('hashchange'));
  }
  return (
    <section id="example" data-draft-pair={directory ? '' : undefined} aria-labelledby="story-example-title" className={styles.demo}>
      <div>
        <h2 id="story-example-title" className={styles.heading}>One idea, different drafts</h2>
        <p className={styles.lead}>Choose a network to see how the same news sounds there.</p>
      </div>
      {directory && <ExampleAssistant />}
      <div role="group" aria-label="Choose a network" className={styles.chooser}>
        {choices.map(({ name, network }) => (
          <Button
            key={network}
            id={`draft-${network}`}
            type="button"
            variant="outline"
            aria-pressed={selected.network === network}
            aria-controls="story-draft-result"
            disabled={!interactive}
            onClick={() => choose(network)}
            className={styles.choice}
          >
            <NetworkIcon network={network} className="size-5" />
            {name}
          </Button>
        ))}
      </div>
      <div className={styles.desk}>
        <div className={styles.brief}>
          <div className={styles.id}>
            {assistant ? <AssistantLogo id={assistant.id} size="directory" /> : <MessageCircle className="size-7" aria-hidden="true" />}
            <strong>Your prompt</strong>
            <StoryCopy key={prompt} text={prompt} what="prompt" />
          </div>
          <p id="example-request" aria-live="polite">{prompt}</p>
          <label className={styles.saveRequest}>
            <input type="checkbox" className="size-5 shrink-0 accent-foreground" disabled={!interactive}
              checked={saveRequest} aria-controls="example-request" onChange={event => setSaveRequest(event.currentTarget.checked)} />
            Ask to save a draft in Builtiz
          </label>
          {saveRequest && <small className={styles.saveHelp}>Send this prompt in your connected assistant. Review the draft in Approvals.</small>}
        </div>
        <svg className={styles.flight} viewBox="0 0 120 58" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 32C32 51 60 46 56 20C52 1 22 23 53 35C73 43 97 20 114 15M94 12L115 14L107 32" />
        </svg>
        <div className={styles.sheet} id="story-draft-result">
          <div aria-live="polite" aria-atomic="true">
            <div className={styles.id}>
              <NetworkIcon network={selected.network} className="size-7" />
              <strong>{selected.name}</strong>
              <small>Draft</small>
            </div>
            <p data-pair-draft={directory ? '' : undefined}>{draft}</p>
          </div>
          <div className={styles.bottom}>
            <StoryCopy key={draft} text={draft} what={`for ${selected.name}`} label="Copy draft" />
            <Link className={styles.netinfo} href={href}>{selected.name} guide <ArrowUpRight className="size-4" aria-hidden="true" /></Link>
          </div>
        </div>
      </div>
      <p className={styles.note}>
        Example only. Nothing is saved or posted.
        {selected.network === 'x' ? ` Posting to X requires a paid plan.${paidAvailable ? '' : ' Paid plans aren’t available yet.'}` : selected.network === 'linkedin' ? ' LinkedIn supports personal profiles.' : ''}
      </p>
    </section>
  );
}
