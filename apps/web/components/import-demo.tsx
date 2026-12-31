'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { RULES } from '@builtiz/connectors/rules';
import type { SocialNetwork } from '@builtiz/contracts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { readVersions } from '@/lib/demo-transfer';
import { currentAccount } from '@/lib/current-account';
import { createDraft, newId } from '@/lib/drafts-api';
import { loadDrafts } from '@/lib/drafts-store';

export function ImportDemo() {
  const router = useRouter();
  const [raw, setRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = useRef<{ id: string; owner: string } | null>(null);
  const saving = useRef(false);
  const draft = readVersions(raw);
  function cancel() {
    if (saving.current) return;
    setRaw('');
    router.replace('/drafts/new');
  }
  async function save() {
    const owner = currentAccount();
    if (!owner || !draft || saving.current || (attempt.current && attempt.current.owner !== owner)) return;
    saving.current = true;
    setBusy(true);
    const id = attempt.current?.id ?? newId();
    attempt.current = { id, owner };
    try {
      await createDraft({ id, title: '', ...draft }, owner);
      if (currentAccount() !== owner) return;
      loadDrafts(true);
      router.replace('/drafts/' + id);
    } catch {
      setFailed(true);
      saving.current = false;
      setBusy(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open) cancel(); }}>
    <DialogContent closeDisabled={busy} className="max-h-[90dvh] overflow-y-auto">
      <DialogTitle>Bring your demo into Builtiz</DialogTitle>
      <DialogDescription>Paste the text from “Copy all versions”. Choose accounts and a time in the editor.</DialogDescription>
      <label className="grid gap-1 text-sm font-semibold">Copied versions
        <textarea className="max-h-36 rounded-xl border border-input-edge bg-card p-3 font-normal" rows={draft ? 2 : 5}
          autoComplete="off" spellCheck={false} readOnly={busy || failed} value={raw} onChange={event => setRaw(event.target.value)} />
      </label>
      {raw && !draft && <p role="alert">Copy all versions from the demo again and paste the full text here.</p>}
      {draft && <div className="grid gap-3 text-sm">
        {Object.entries(draft.versions).map(([network, text]) => <div key={network}>
          <strong>{RULES[network as SocialNetwork].name}</strong>
          <p className="whitespace-pre-wrap [overflow-wrap:anywhere]" dir="auto">{text}</p>
        </div>)}
      </div>}
      {failed && <p role="alert">Couldn’t confirm the save. Try again to open the same draft, or check Drafts.</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={cancel}>Cancel</Button>
        <Button disabled={!draft || busy} onClick={() => void save()}>{busy ? 'Saving…' : failed ? 'Try again' : 'Save as a new draft'}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}
