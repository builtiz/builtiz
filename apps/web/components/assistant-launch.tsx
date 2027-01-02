'use client';

import { ArrowUpRight } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@/components/ui/button';
import { setupAction, type SetupProvider } from '@/lib/assistant-step';

const subscribe = () => () => {};
const hydrated = () => true;
const server = () => false;

export function copySetupFeedback(provider: Pick<SetupProvider, 'id' | 'name'>, copied: boolean) {
  if (!copied) return `Copy didn’t work. Select the address below and paste it into ${provider.name}.`;
  switch (provider.id) {
    case 'chatgpt': return 'Address copied. Paste it into the custom MCP server field in ChatGPT.';
    case 'gemini': return 'Address copied. Paste it when creating a custom app in Gemini.';
    case 'mistral-vibe': return 'Address copied. Paste it into the Server field in Mistral Vibe.';
    default: return `Address copied. Paste it into ${provider.name}.`;
  }
}

/** A reviewed provider form is a shortcut, never evidence of a connection. */
export function AssistantLaunch({ provider, address }: {
  provider: SetupProvider;
  address: string;
}) {
  const [message, setMessage] = useState('');
  const interactive = useSyncExternalStore(subscribe, hydrated, server);
  const action = setupAction(provider, address);
  if (!action) return null;
  const copy = async () => {
    if (!action.copyText) return;
    try {
      await navigator.clipboard.writeText(action.copyText);
      setMessage(copySetupFeedback(provider, true));
    } catch {
      setMessage(copySetupFeedback(provider, false));
    }
  };
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      {provider.setupLink?.reuse ? <p className="text-body text-ink-secondary">{provider.setupLink.reuse}</p> : null}
      {action.prefilled ? (
        <p className="text-body text-ink-secondary">
          Check the address before you continue. You choose access in Builtiz.
        </p>
      ) : null}
      <Button asChild className="min-h-11 h-auto max-w-full py-2 text-center whitespace-normal">
        <a href={action.href} target="_blank" rel="noopener noreferrer" onClick={action.copy && interactive ? () => void copy() : undefined}>
          {action.copy && !interactive ? provider.setupLink?.label : action.label}
          <ArrowUpRight aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
        </a>
      </Button>
      {action.copy ? <p role="status" className="text-body empty:sr-only">{message}</p> : null}
    </div>
  );
}
