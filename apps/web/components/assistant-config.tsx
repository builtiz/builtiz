'use client';

import { useId, useState, useSyncExternalStore, type ReactNode } from 'react';
import { NativeSelect } from '@/components/ui/native-select';

const subscribe = () => () => {};
const interactive = () => true;
const server = () => false;

/** Keep the address first. Only people editing a settings file need to choose a format. */
export function AssistantConfig({ formats }: { formats: { key: string; example: ReactNode }[] }) {
  const [choice, setChoice] = useState('');
  const ready = useSyncExternalStore(subscribe, interactive, server);
  const id = useId();
  if (!formats.length) return null;
  const selected = formats.find(format => format.key === choice) ?? formats[0]!;
  return (
    <details className="min-w-0">
      <summary className="min-h-11 cursor-pointer py-3 text-body font-medium underline">Use a JSON file</summary>
      <div className="flex min-w-0 flex-col gap-2">
        <p className="text-body text-ink-secondary">Match the format in your assistant’s guide. Add the Builtiz entry and keep your existing settings.</p>
        {ready ? (
          <>
            <label htmlFor={id} className="text-body font-semibold">Settings format</label>
            <NativeSelect id={id} value={selected.key} onChange={event => setChoice(event.target.value)}>
              {formats.map(item => <option key={item.key} value={item.key}>{item.key}</option>)}
            </NativeSelect>
            <div key={selected.key} className="min-w-0">{selected.example}</div>
          </>
        ) : formats.map(item => (
          <details key={item.key}>
            <summary className="min-h-11 cursor-pointer py-3 text-body">{item.key}</summary>
            {item.example}
          </details>
        ))}
      </div>
    </details>
  );
}
