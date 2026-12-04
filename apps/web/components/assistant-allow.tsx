'use client';

import type { AssistantRequest, SocialAccount } from '@builtiz/contracts';
import { Check, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AssistantChoices, type Choice } from '@/components/assistant-choices';
import { Button } from '@/components/ui/button';
import { allowRequest, denyRequest, describeRequest, NEVER, startingChoice } from '@/lib/assistants';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { CardLoading, CardMessage, MainButton, SignInCard } from './sign-in/pieces';

type Loaded = { request: AssistantRequest; socialAccounts: SocialAccount[] | null };

/**
 * The permission screen an AI assistant opens when it connects: "Allow Claude to use Builtiz?", what it may do,
 * where it may post, what it can never do, and where the request came from. Allow and Not now send the browser back
 * to the assistant. A signed-out person is sent to sign in and comes back here with the same request.
 */
export function AssistantAllowScreen() {
  const [request, setRequest] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | 'expired' | 'unreachable' | undefined>(undefined);
  const [message, setMessage] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice>({ canPost: true, socialAccountIds: [] });
  const [waiting, setWaiting] = useState<'allow' | 'deny' | null>(null);

  useEffect(() => {
    const search = window.location.search.slice(1);
    setRequest(search);
    if (!search) {
      setLoaded('expired');
      return;
    }
    void (async () => {
      const described = await describeRequest(search);
      if (described.kind === 'signed_out') {
        window.location.replace(`/sign-in?next=${encodeURIComponent(`/assistants/allow?${search}`)}`);
        return;
      }
      if (described.kind === 'refused') {
        setMessage(described.message);
        setLoaded('expired');
        return;
      }
      if (described.kind === 'unreachable') {
        setLoaded('unreachable');
        return;
      }
      const socialAccounts = await listSocialAccounts().then((answer) => answer.accounts).catch(() => null);
      const usable = (socialAccounts ?? []).filter((account) => account.state !== 'disconnected').map((account) => account.id);
      setChoice(startingChoice(described.value.connected, usable));
      setLoaded({ request: described.value, socialAccounts });
    })();
  }, []);

  if (loaded === undefined) {
    return (
      <SignInCard title="Connect an AI assistant">
        <CardLoading />
      </SignInCard>
    );
  }
  if (loaded === 'expired' || loaded === 'unreachable') {
    return (
      <SignInCard title={loaded === 'expired' ? 'This request has expired' : 'Builtiz did not answer'}>
        <p className="text-body text-ink-secondary">
          {loaded === 'expired'
            ? message ?? 'Nothing was connected. Start again from your AI assistant.'
            : 'Nothing was connected. Reload this page in a minute to try again.'}
        </p>
      </SignInCard>
    );
  }

  const { name, address } = loaded.request;
  const answer = async (allow: boolean) => {
    if (!request || waiting) return;
    setWaiting(allow ? 'allow' : 'deny');
    setMessage(null);
    const result = allow ? await allowRequest(request, choice) : await denyRequest(request);
    if (result.kind === 'ok') {
      // Back to the assistant, which finishes connecting.
      window.location.assign(result.value.url);
      return;
    }
    setWaiting(null);
    if (result.kind === 'signed_out') window.location.replace(`/sign-in?next=${encodeURIComponent(`/assistants/allow?${request}`)}`);
    else setMessage(result.kind === 'refused' ? result.message : "Builtiz couldn't do this right now. Nothing was connected. Try again in 1 minute.");
  };

  return (
    <SignInCard title={`Allow ${name} to use Builtiz?`}>
      <p className="text-body text-ink-secondary [overflow-wrap:anywhere]">
        The request came from <span className="font-semibold text-foreground">{address}</span>. Allow it only if you asked {name} to connect to Builtiz.
      </p>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void answer(true);
        }}
      >
        <AssistantChoices name={name} value={choice} onChange={setChoice} socialAccounts={loaded.socialAccounts} />
        <div className="flex flex-col gap-1.5">
          <p className="text-body font-semibold">{name} can never</p>
          <ul className="flex flex-col gap-1">
            {NEVER.map((line) => (
              <li key={line} className="flex items-center gap-2 text-body text-ink-secondary">
                <X className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                {line}
              </li>
            ))}
          </ul>
        </div>
        <p className="flex items-start gap-2 text-body text-ink-secondary">
          <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          You can change this or disconnect {name} at any time in Settings.
        </p>
        {message ? <CardMessage tone="problem">{message}</CardMessage> : null}
        {/* The keyboard does not start on Allow: one stray Enter must never let an assistant in. */}
        <MainButton waiting={waiting === 'allow'} waitingWords="Allowing…">
          Allow
        </MainButton>
        <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={waiting !== null || undefined} onClick={() => void answer(false)}>
          {waiting === 'deny' ? 'Going back…' : 'Not now'}
        </Button>
      </form>
    </SignInCard>
  );
}
