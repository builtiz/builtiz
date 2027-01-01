'use client';

import { useRef, useState } from 'react';
import { refusedForNotSignedIn } from '@/lib/refused';
import { refusedReplyWords } from '@/lib/email-refused';
import { theSession, useSession } from '@/lib/session-store';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { Button } from '@/components/ui/button';
import { SUPPORT_EMAIL, supportMessage } from '@/lib/support-message';
import { currentAccount } from '@/lib/current-account';
import { ACCOUNT_HEADER } from '@/lib/drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from '@/lib/proxy-rules';

export function SupportForm({ inApp, initialReference, billing }: { inApp: boolean; billing?: boolean; initialReference?: string | null }) {
  const [topic, setTopic] = useState(billing ? 'Billing' : 'Help');
  const [message, setMessage] = useState('');
  const [reference, setReference] = useState(initialReference ?? '');
  const [copied, setCopied] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'uncertain' | 'retry' | 'unavailable' | 'limited' | 'verify' | 'refused' | 'invalid'>('idle');
  const [sendReference, setSendReference] = useState<string | null>(null);
  const followUp = sendReference ? `${message.trim()}\n\nSupport reference: ${sendReference}` : message;
  const draft = supportMessage(topic, followUp, reference);
  const sending = useRef(false);
  const messageInput = useRef<HTMLTextAreaElement>(null);
  const [account] = useState(currentAccount);
  const refusedReply = refusedReplyWords(useSession().me);
  const canSend = Boolean(message.trim()) && (state === 'idle' || state === 'retry');
  async function send() {
    if (!account || currentAccount() !== account || !canSend || sending.current) return;
    sending.current = true;
    setState('sending');
    try {
      const response = await fetch('/api/support', {
        method: 'POST', headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE, [ACCOUNT_HEADER]: account },
        body: JSON.stringify({ topic, message: message.trim(), ...(reference.trim() ? { reference: reference.trim() } : {}) }),
      });
      if (currentAccount() !== account) return;
      if (response.status === 401) {
        setState('idle');
        refusedForNotSignedIn();
        return;
      }
      const result: unknown = await response.json().catch(() => null);
      if (currentAccount() !== account) return;
      const code = result && typeof result === 'object' && 'code' in result ? result.code : null;
      if (response.status === 202 && result && typeof result === 'object' && 'accepted' in result && result.accepted === true) {
        const receipt = response.headers.get('x-builtiz-reference');
        if (receipt && /^sup_[0-9a-f]{32}$/.test(receipt)) setSendReference(receipt);
        return setState('sent');
      }
      if (response.status === 403) {
        if (code === 'support_email_unverified') return setState('verify');
        setState('refused');
        // A different person may have signed in elsewhere. The session gate clears the previous form.
        void theSession().check();
        return;
      }
      if (response.status === 400) return setState('invalid');
      if (response.status === 429) return setState('limited');
      if (response.status === 503 && code === 'support_retryable') return setState('retry');
      if (response.status === 503 && code === 'support_unavailable') return setState('unavailable');
      if (response.status === 409 && code === 'support_unconfirmed' && result && typeof result === 'object' &&
          'reference' in result && typeof result.reference === 'string' && /^sup_[0-9a-f]{32}$/.test(result.reference)) {
        setSendReference(result.reference);
      }
      // A proxy timeout can arrive while the API is still handing the message to the mail server.
      setState('uncertain');
    } catch { setState('uncertain'); } finally { sending.current = false; }
  }
  function edit() {
    setCopied('');
    if (state !== 'sending' && state !== 'uncertain') {
      setSendReference(null);
      setState('idle');
    }
  }
  function startAnother() {
    setTopic(billing ? 'Billing' : 'Help');
    setMessage('');
    setReference('');
    setSendReference(null);
    setCopied('');
    setState('idle');
    requestAnimationFrame(() => messageInput.current?.focus());
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(`To: ${SUPPORT_EMAIL}\nSubject: ${draft.subject}\n\n${draft.body}`);
      setCopied('Copied. Paste it into your email app.');
    } catch {
      setCopied('Could not copy. Select and copy the text below.');
    }
  }
  return <Section className="w-full max-w-column" aria-labelledby="support-title">
    <SectionHeader title="How can we help?" titleId="support-title" />
    <SectionBody>
      <p>Tell us about a problem, ask about billing, or share an idea. Nothing is sent until you choose to send it.</p>
      {refusedReply ? <p className="[overflow-wrap:anywhere]"><strong>{refusedReply}</strong></p> : null}
      <label htmlFor="support-topic" className="font-semibold">Topic</label>
      <select id="support-topic" value={topic} disabled={state === 'sending' || state === 'uncertain'} onChange={event => { edit(); setTopic(event.target.value); }} className="rounded-lg border bg-card p-2">
        <option>Help</option><option>Bug report</option><option>Billing</option><option>Feedback</option><option>Feature request</option>
      </select>
      <label htmlFor="support-message" className="font-semibold">Your message</label>
      <textarea ref={messageInput} id="support-message" aria-describedby="support-limit" maxLength={2000} value={message} disabled={state === 'sending'} readOnly={state === 'uncertain'} onChange={event => { edit(); setMessage(event.target.value); }} rows={6} className="w-full rounded-lg border bg-card p-2" placeholder="What would you like us to know?" />
      <p id="support-limit" className="text-ink-secondary">{message.length} of 2,000 characters{inApp && !message.trim() && state === 'idle' ? ' · Write a message to enable sending.' : ''}</p>
      <label htmlFor="support-reference" className="font-semibold">Reference or other context (optional)</label>
      <input id="support-reference" maxLength={120} value={reference} disabled={state === 'sending'} readOnly={state === 'uncertain'} onChange={event => { edit(); setReference(event.target.value); }} className="w-full rounded-lg border bg-card p-2" />
      {topic === 'Billing' && !billing && !initialReference ? <p>Looking for an invoice or a payment method? <a className="text-link underline" href="/settings/plan" target="_blank" rel="noreferrer">Open Plan and billing<span className="sr-only"> (opens in a new tab)</span></a></p> : null}
      <p className="text-ink-secondary">{inApp && !refusedReply ? 'We include your account email so we can reply. ' : ''}Leave out passwords, payment details and private links.</p>
      {inApp ? <div className="flex flex-wrap gap-2"><Button type="button" disabled={!canSend} onClick={() => void send()}>Send to Builtiz</Button></div> : null}
      {state === 'sending' ? <p role="status">Sending…</p> : null}
      {state === 'sent' ? <p role="status" className="[overflow-wrap:anywhere]">Your message was sent to Builtiz.{sendReference ? <> For follow-up, use reference <strong>{sendReference}</strong>.</> : null}</p> : null}
      {state === 'uncertain' ? <p role="alert" className="[overflow-wrap:anywhere]">We could not confirm delivery. Please do not send the same message again immediately. You can use email to follow up.{sendReference ? <> We included support reference <strong>{sendReference}</strong> in the email draft.</> : null}</p> : null}
      {state === 'retry' ? <p role="alert">Nothing was sent. Try again in a moment or use email.</p> : null}
      {state === 'limited' ? <p role="alert">Too many requests. Please try later or use email.</p> : null}
      {state === 'refused' ? <p role="alert">Nothing was sent. Check which account is signed in before trying again.</p> : null}
      {state === 'invalid' ? <p role="alert">Nothing was sent. Check your message and keep the reference on one line.</p> : null}
      {state === 'verify' ? <p role="alert">Confirm your email before sending, or use your email app.</p> : null}
      {state === 'unavailable' ? <p role="alert">Support is unavailable. Please use email or copy your message.</p> : null}
      <div className="flex flex-wrap gap-2">{draft.href.length <= 1800 ? <Button variant={inApp ? "secondary" : "default"} asChild><a href={draft.href}>Open email draft</a></Button> : <p>Your message is too long for an email link. Copy it below.</p>}<Button variant="secondary" onClick={() => void copy()}>Copy email</Button></div>
      {state === 'sent' || state === 'uncertain' ? (
        <Button variant="outline" className="self-start" onClick={startAnother}>Write another message</Button>
      ) : null}
      <p role="status">{copied}</p>
      <details><summary>Show text to copy</summary><p className="whitespace-pre-wrap break-words">{`To: ${SUPPORT_EMAIL}\nSubject: ${draft.subject}\n\n${draft.body}`}</p></details>
    </SectionBody>
  </Section>;
}
