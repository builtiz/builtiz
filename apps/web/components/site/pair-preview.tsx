'use client';

import { StoryPuffin } from './story-puffin';
import Link from 'next/link';
import { ArrowRight, ArrowUpRight, ChevronDown, Paperclip, Send, X } from 'lucide-react';
import { useCallback, useRef, useState, type CSSProperties } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { AssistantLogo } from '@/components/assistant-logo';
import { assistantCategory } from '@/lib/assistant-categories';
import { matchesAssistant } from '@/lib/assistant-search';
import { matchesNetwork } from '@/lib/guide-discovery';
import type { FooterLink } from '@/lib/site-map';
import type { ExampleNetwork } from '@/lib/site-story-drafts';
import { useDraftSelection, type SampleClient, type SampleNetwork } from './draft-selection';
import { GuidePickerList } from './guide-picker';
import { NetworkIcon } from './network-icon';
import css from './pair-preview.module.css';

type Picker = 'assistant' | 'network';
const hues: Record<ExampleNetwork, number> = { linkedin: 212, bluesky: 197, discord: 244, telegram: 194, mastodon: 258, x: 220 };

function PickerDialog({ kind, dismiss }: { kind: Picker; dismiss: () => void }) {
  const selection = useDraftSelection();
  const modal = useRef<HTMLDialogElement>(null);
  // Keep a stable ref so changing the query never opens the dialog again.
  const show = useCallback((element: HTMLDialogElement | null) => {
    modal.current = element;
    if (element && !element.open) element.showModal();
  }, []);
  const [query, search] = useState('');
  if (!selection) return null;
  const { networks, clients, client, network } = selection;
  const assistant = kind === 'assistant';
  const items: (FooterLink & { id: string })[] = assistant
    ? clients.filter(one => matchesAssistant(one, query)).map(one => ({
        href: one.href, label: one.name, mark: { assistant: one.id }, id: one.id,
      }))
    : networks.filter(one => matchesNetwork(one.name, query)).map(one => ({
        href: '/networks/' + one.id, label: one.name, mark: { network: one.id }, id: one.id,
      }));
  const label = assistant ? 'Choose an assistant' : 'Choose a network';
  const large = (assistant ? clients : networks).length > 8;
  function closePicker() {
    // Restore focus and clear the picker together. The native close event can
    // arrive after a second Enter, leaving the trigger unable to reopen it.
    modal.current?.close();
    dismiss();
  }
  function choose(id: string) {
    if (assistant) selection?.chooseClient(id);
    else {
      const next = networks.find(one => one.id === id);
      if (next) selection?.chooseNetwork(next.id);
    }
    closePicker();
  }
  return (
    <dialog ref={show} className={css.dialog} aria-label={label} onCancel={event => { event.preventDefault(); closePicker(); }}
      onClick={event => { if (event.target === event.currentTarget) closePicker(); }}>
      <div className={css.panel}>
        <div className={css.title}>
          <strong>{label}</strong>
          <button type="button" aria-label="Close" onClick={closePicker}><X aria-hidden="true" size={19} /></button>
        </div>
        {large && <input type="search" value={query} onChange={event => search(event.target.value)}
          placeholder="Search by name" aria-label="Search by name" />}
        <GuidePickerList items={items} grouped={assistant && large} wide={large || !assistant}
          renderLink={(item, marks, className) => (
            <button type="button" className={className + ' w-full text-left aria-pressed:bg-muted aria-pressed:font-semibold'}
              aria-description={!assistant && item.id === 'x' ? 'Paid plan required' : undefined}
              aria-pressed={item.id === (assistant ? client?.id : network?.id)} onClick={() => choose(item.id)}>
              {marks}{item.label}
            </button>
          )} />
        {!items.length && <p role="status">No matches. Try another name.</p>}
        <Link className={css.detail} href={assistant ? '/assistants#assistants' : '/networks#choose-network'} onClick={closePicker}>
          {assistant ? 'All assistant guides' : 'All network guides'} <ArrowRight aria-hidden="true" size={16} />
        </Link>
      </div>
    </dialog>
  );
}

function Source({ client }: { client: SampleClient }) {
  return <><AssistantLogo id={client.id} size="home" /><span>{client.name}</span></>;
}

function Destination({ network }: { network: SampleNetwork }) {
  return <><NetworkIcon network={network.id} className="size-5 shrink-0" />{network.name}</>;
}

/** Keep the picker next to the editable choice in the directory example. */
export function ExampleAssistant() {
  const selection = useDraftSelection();
  const [open, setOpen] = useState(false);
  if (!selection?.client || !selection.network) return null;
  const { client, network, interactive } = selection;
  return (
    <div className={css.exampleChooser}>
      <div className={css.pair}>
        <button type="button" aria-label={`${client.name}, choose assistant`} aria-haspopup="dialog"
          disabled={!interactive} onClick={() => setOpen(true)}>
          <Source client={client} /><ChevronDown aria-hidden="true" size={15} />
        </button>
      </div>
      <Link className={css.detail} href={client.href + '?network=' + network.id} prefetch={false}>
        {client.name} setup <ArrowUpRight size={15} aria-hidden="true" />
      </Link>
      {client.proposed && <small>Proposed assistant</small>}
      {open && <PickerDialog kind="assistant" dismiss={() => setOpen(false)} />}
    </div>
  );
}

export function PairPreview({ mode, currentNetwork, paidAvailable }: {
  mode: 'home' | 'network' | 'guide'; currentNetwork?: string; paidAvailable: boolean;
}) {
  const selection = useDraftSelection();
  const [picker, open] = useState<Picker | null>(null);
  if (!selection?.client || !selection.network) return null;
  const { client, network, networks, chooseNetwork, interactive } = selection;
  const hero = mode === 'guide';
  const category = assistantCategory(client.id);
  const coding = category === 'Coding';
  const hue = hues[network.id];
  const guideHref = client.href + '?network=' + network.id;
  const networkHref = '/networks/' + network.id + '?assistant=' + encodeURIComponent(client.id);
  const price = network.id === 'x' ? ' X requires a paid plan.' + (paidAvailable ? '' : ' Paid plans aren’t available yet.') : '';
  const source = (
    <button type="button" aria-label={`${client.name}, choose assistant`} aria-haspopup="dialog" disabled={!interactive} onClick={() => open('assistant')}>
      <Source client={client} /><ChevronDown aria-hidden="true" size={15} />
    </button>
  );
  const sheet = (
    <div className={css.scene} data-kind={category} data-network={network.id}>
      {/* The network directory also shows the puffin in its header. Start both together to share its request. */}
      <StoryPuffin
        className={css.puffin}
        compact={mode !== 'home'}
        eager={hero || (mode === 'network' && !currentNetwork)}
      />
      <div className={css.note}>
        <div className={css.from}>
          {coding ? <span className={css.terminal} aria-hidden="true">›_</span> : category === 'Work apps' ? <Paperclip size={16} aria-hidden="true" /> : null}
          <Source client={client} />
        </div>
        <p key={client.id}>{client.sample.idea}</p>
      </div>
      <div className={css.paper}>
        <span className={css.route} aria-hidden="true"><Send size={15} key={network.id} /></span>
        <div aria-live="polite" aria-atomic="true">
          <div className={css.author}><Destination network={network} /><span>Sample draft</span></div>
          <p data-pair-draft="" key={client.id + network.id}>{client.sample.drafts[network.id]}</p>
        </div>
        <div role="group" aria-label="Preview a network draft" className={css.choices}>
          {networks.map(({ id, name }) => {
            const mark = <NetworkIcon network={id} className="size-5 shrink-0" />;
            return interactive ? (
              <button key={id} type="button" aria-label={name} title={name} aria-pressed={network.id === id}
                aria-description={id === 'x' ? 'Paid plan required' : undefined} onClick={() => chooseNetwork(id)}>{mark}</button>
            ) : <a key={id} aria-label={name} href={hero ? '#draft-' + id : '/networks/' + id + '?assistant=' + encodeURIComponent(client.id)}>{mark}</a>;
          })}
        </div>
        {hero && <div className={css.more}>
          <a href={'#draft-' + network.id} className={css.detail}>View {network.name} example <ArrowRight size={15} aria-hidden="true" /></a>
        </div>}
        {(price || client.proposed) && <small>{client.proposed ? 'Proposed assistant. ' : ''}{price}</small>}
      </div>
    </div>
  );
  return (
    <div data-draft-pair="" data-mode={mode} className={hero ? css.hero : css.block}
      style={{ '--destination-hue': hue } as CSSProperties}>
      {!hero && <div className={css.copy}>
        <div className={css.pair}>
          {source}<ArrowRight aria-hidden="true" size={17} />
          <button type="button" aria-label={`${network.name}, choose network`} aria-haspopup="dialog" disabled={!interactive} onClick={() => open('network')}>
            <Destination network={network} /><ChevronDown aria-hidden="true" size={15} />
          </button>
        </div>
        <h2>{client.sample.title}</h2>
        <p>{client.sample.lead}</p>
        <div className={css.actions}>
          <Link className={buttonVariants({ className: css.guideAction })} data-slot="button" data-main="" prefetch={false} href={guideHref}>{client.name} guide <ArrowUpRight aria-hidden="true" size={18} /></Link>
          {network.id !== currentNetwork ? <Link className={css.detail} prefetch={false} href={networkHref}>{network.name} guide</Link>
            : <a className={css.detail} href="#example">{network.name} example</a>}
        </div>
        <small>Example only. Nothing is sent, saved or posted.</small>
      </div>}
      {sheet}
      {picker && <PickerDialog kind={picker} dismiss={() => open(null)} />}
    </div>
  );
}
