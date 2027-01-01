'use client';

import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { VOICE_LIMIT, voiceInstruction, voiceTemplate } from '@/lib/brand-voice';
import { currentAccount } from '@/lib/current-account';
import { TEMPLATE_NAME_MAX, type PostTemplate } from '@/lib/post-templates';
import { listPostTemplates, putPostTemplate, TemplateProblem } from '@/lib/post-templates-api';

/** A local, optional style reference. Only the separate save action persists an example. */
export function BrandVoice({ onChange }: { onChange: (instruction: string) => void }) {
  const [owner] = useState(currentAccount);
  const [templates, setTemplates] = useState<PostTemplate[]>([]);
  const [sample, setSample] = useState('');
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const last = useRef<PostTemplate | null>(null);
  const waiting = useRef(false);

  function change(text: string, id = '') {
    setSelected(id);
    setSample(text);
    setStatus('');
    onChange(voiceInstruction(text));
  }

  async function load() {
    if (!owner || waiting.current || currentAccount() !== owner) return;
    waiting.current = true;
    setBusy(true);
    try {
      const items = await listPostTemplates(owner);
      if (currentAccount() !== owner) return;
      setTemplates(items);
      setStatus('');
    } catch {
      setTemplates([]);
      setStatus('Could not load templates. Reopen Brand voice to retry or type a sample.');
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  }

  async function save() {
    if (!owner || currentAccount() !== owner || waiting.current || !name.trim() || !voiceInstruction(sample)) return;
    waiting.current = true;
    setBusy(true);
    try {
      const item = voiceTemplate(last.current, name, sample);
      last.current = item;
      const saved = await putPostTemplate(owner, item);
      if (currentAccount() !== owner) return;
      setTemplates(items => [saved, ...items.filter(other => other.id !== saved.id)]);
      setSelected(saved.id);
      setName('');
      setSaving(false);
      setStatus('Saved across devices. Manage this template in Write.');
      last.current = null;
    } catch (error) {
      setStatus(error instanceof TemplateProblem && error.sentence
        ? error.sentence : 'Could not confirm the save. Retry with the same name and sample.');
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  }

  return (
    <details className="min-w-0 text-body" onToggle={event => { if (event.currentTarget.open) void load(); }}>
      <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">{sample.trim() ? 'Brand voice included' : 'Brand voice (optional)'}</summary>
      <div className="grid min-w-0 gap-2 pb-1">
        <p className="text-ink-secondary">Choose a template or paste a short example. The sample goes into the request you copy.</p>
        {templates.length > 0 && (
          <label className="grid min-w-0 gap-1 font-medium">Saved templates
            <NativeSelect value={selected} disabled={busy} onChange={event => {
              const item = templates.find(template => template.id === event.target.value);
              change(item?.text.slice(0, VOICE_LIMIT).replace(/[\uD800-\uDBFF]$/, '') ?? '', item?.id);
              setSaving(false);
              if (item && item.text.length > VOICE_LIMIT) setStatus('Only the first 600 characters are included. Edit the excerpt below.');
            }}>
              <option value="">Use my own sample</option>
              {templates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
            </NativeSelect>
          </label>
        )}
        <label className="grid min-w-0 gap-1 font-medium">Writing sample
          <textarea rows={3} maxLength={VOICE_LIMIT} value={sample} disabled={busy && saving} autoComplete="off"
            className="min-w-0 resize-y rounded-md border border-input-edge bg-card p-2.5 text-body font-normal leading-6"
            placeholder="Sunday at the library? Bring your book. Coffee is on us."
            onChange={event => change(event.currentTarget.value)} />
        </label>
        {sample.trim() && <div className="flex flex-wrap gap-2">
          {!selected && !saving && <Button type="button" variant="outline" disabled={busy} onClick={() => setSaving(true)}>Save as template</Button>}
          <Button type="button" variant="ghost" disabled={busy} onClick={() => { change(''); setName(''); setSaving(false); }}>Remove from request</Button>
        </div>}
        {saving && sample.trim() && <div className="grid gap-2">
          <label className="grid gap-1 font-medium">Template name
            <Input value={name} maxLength={TEMPLATE_NAME_MAX} disabled={busy} onChange={event => setName(event.currentTarget.value)} />
          </label>
          <p className="text-ink-secondary">You can reuse this on any signed-in device. Assistants with saved template access can read it.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={busy || !name.trim()} onClick={() => void save()}>Save template</Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={() => setSaving(false)}>Cancel</Button>
          </div>
        </div>}
        <p role="status" className="text-ink-secondary empty:sr-only">{busy ? 'Working…' : status}</p>
      </div>
    </details>
  );
}
