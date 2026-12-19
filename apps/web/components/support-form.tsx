'use client';

import { useRef, useState } from 'react';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { Button } from '@/components/ui/button';
import { SUPPORT_EMAIL, supportMessage } from '@/lib/support-message';
import { currentAccount } from '@/lib/current-account';
import { ACCOUNT_HEADER } from '@/lib/drafts-api';
import { CLIENT_HEADER, CLIENT_HEADER_VALUE } from '@/lib/proxy-rules';

export function SupportForm({ inApp }: { inApp: boolean }) {
  const [topic, setTopic] = useState('Help');
  const [message, setMessage] = useState('');
  const [reference, setReference] = useState('');
  const [copied, setCopied] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'uncertain' | 'unavailable' | 'limited' | 'verify'>('idle');
  const draft = supportMessage(topic, message, reference);
  const sending = useRef(false);
  async function send() {
    const account = currentAccount();
    if (!account || !message.trim() || state !== 'idle' || sending.current) return;
    sending.current = true;
    setState('sending');
    try {
      const response = await fetch('/api/support', {
        method: 'POST', headers: { 'content-type': 'application/json', [CLIENT_HEADER]: CLIENT_HEADER_VALUE, [ACCOUNT_HEADER]: account },
        body: JSON.stringify({ topic, message: message.trim(), ...(reference.trim() ? { reference: reference.trim() } : {}) }),
      });
      if (currentAccount() !== account) return setState('uncertain');
      if (response.status === 202) {
        const result: unknown = await response.json().catch(() => null);
        return setState(result && typeof result === 'object' && 'accepted' in result && result.accepted === true ? 'sent' : 'uncertain');
      }
      if (response.status === 409) return setState('uncertain');
      if (response.status === 403) return setState('verify');
      if (response.status === 429) return setState('limited');
      setState('unavailable');
    } catch { setState('uncertain'); } finally { sending.current = false; }
  }
  function edit() {
    setCopied('');
    if (state === 'sent' || state === 'unavailable') setState('idle');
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
      <label htmlFor="support-topic" className="font-semibold">Topic</label>
      <select id="support-topic" value={topic} disabled={state === 'sending'} onChange={event => { edit(); setTopic(event.target.value); }} className="rounded-lg border bg-card p-2">
        <option>Help</option><option>Bug report</option><option>Billing</option><option>Feedback</option><option>Feature request</option>
      </select>
      <label htmlFor="support-message" className="font-semibold">Your message</label>
      <textarea id="support-message" aria-describedby="support-limit" maxLength={2000} value={message} disabled={state === 'sending'} onChange={event => { edit(); setMessage(event.target.value); }} rows={6} className="w-full rounded-lg border bg-card p-2" placeholder="What would you like us to know?" />
      <p id="support-limit" className="text-ink-secondary">{message.length} of 2,000 characters</p>
      <label htmlFor="support-reference" className="font-semibold">Reference or other context (optional)</label>
      <input id="support-reference" maxLength={120} value={reference} disabled={state === 'sending'} onChange={event => { edit(); setReference(event.target.value); }} className="w-full rounded-lg border bg-card p-2" />
      {topic === 'Billing' ? <p>Looking for an invoice or a payment method? <a className="text-link underline" href="/settings/plan">Open Plan and billing</a></p> : null}
      <p className="text-ink-secondary">{inApp ? 'We include your account email so we can reply. ' : ''}Leave out passwords, payment details and private links.</p>
      {inApp ? <div className="flex flex-wrap gap-2"><Button type="button" disabled={!message.trim() || state !== 'idle'} onClick={() => void send()}>Send to Builtiz</Button></div> : null}
      {state === 'sending' ? <p role="status">Sending…</p> : null}
      {state === 'sent' ? <p role="status">Your message was sent to Builtiz.</p> : null}
      {state === 'uncertain' ? <p role="alert">We could not confirm delivery. Please do not send the same message again immediately. You can use email to follow up.</p> : null}
      {state === 'limited' ? <p role="alert">Too many requests. Please try later or use email.</p> : null}
      {state === 'verify' ? <p role="alert">Confirm your email before sending, or use your email app.</p> : null}
      {state === 'unavailable' ? <p role="alert">Support is unavailable. Please use email or copy your message.</p> : null}
      <div className="flex flex-wrap gap-2">{draft.href.length <= 1800 ? <Button variant={inApp ? "secondary" : "default"} asChild><a href={draft.href}>Open email draft</a></Button> : <p>Your message is too long for an email link. Copy it below.</p>}<Button variant="secondary" onClick={() => void copy()}>Copy email</Button></div>
      <p role="status">{copied}</p>
      <details><summary>Show text to copy</summary><p className="whitespace-pre-wrap break-words">{`To: ${SUPPORT_EMAIL}\nSubject: ${draft.subject}\n\n${draft.body}`}</p></details>
    </SectionBody>
  </Section>;
}
