'use client';

import { useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { closeName, NAME_MAX, nameProblem, nameWords, readName, type NameAsked } from '../lib/account-name';
import { theSession } from '../lib/session-store';
import { isGone, nameSocialAccount } from '../lib/social-accounts-api';
import { loadSocialAccounts } from '../lib/social-accounts-store';
import { socialAccountNamed } from '../lib/social-accounts-store';
import { say } from '../lib/toasts';
import { Field, MainButton } from './sign-in/pieces';

/**
 * One field: the name of a channel the network does not name (Discord). Asked once right after connecting, and from
 * the row's menu. Save keeps it; Not now leaves the channel unnamed, and the row's menu can name it later.
 */
export function NameDialog({ asked }: { asked: NameAsked }) {
  const words = nameWords(asked.account.network, asked.first);
  const [owner] = useState(() => theSession().account());
  const [typed, setTyped] = useState(asked.account.network === 'telegram' ? asked.account.telegramLabel ?? '' : asked.account.name);
  const [problem, setProblem] = useState<string | null>(null);
  const [refusals, setRefusals] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const problemId = useId();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (waiting) return;
    const name = readName(typed);
    if (name === null) {
      setProblem(nameProblem(typed, words));
      setRefusals((count) => count + 1);
      field.current?.focus();
      return;
    }
    setWaiting(true);
    setProblem(null);
    try {
      const saved = await nameSocialAccount(asked.account.id, name, owner);
      socialAccountNamed(saved.id, saved.name, saved.telegramLabel, saved.telegramChatTitle);
      closeName();
      say(words.saved(saved.name), { tone: 'worked' });
    } catch (failure) {
      // Disconnected meanwhile (in another tab): the list is read again, and the dialog says so.
      if (isGone(failure)) loadSocialAccounts(true);
      setProblem(isGone(failure) ? words.gone : words.failed);
      setRefusals((count) => count + 1);
      setWaiting(false);
      field.current?.focus();
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open || waiting ? undefined : closeName())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        closeDisabled={waiting}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          field.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // Back to the channel's row, or to the place itself.
          const to =
            document.querySelector<HTMLElement>(`[data-account="${CSS.escape(asked.account.id)}"] [data-account-menu]`) ??
            document.querySelector<HTMLElement>('[data-accounts-list]') ??
            document.querySelector<HTMLElement>('main h1');
          if (!to) return;
          event.preventDefault();
          if (to instanceof HTMLHeadingElement) to.tabIndex = -1;
          to.focus();
        }}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold">{words.title}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">
            {asked.account.network === 'telegram' ? <span className="mb-1 block font-medium [overflow-wrap:anywhere]">{asked.account.name}</span> : null}
            {words.description}
          </DialogDescription>
        </div>
        <form className="flex flex-col gap-3.5" noValidate aria-busy={waiting || undefined} onSubmit={(event) => void submit(event)}>
          <Field label={words.label}>
            {(props) => (
              <>
                <Input
                  {...props}
                  ref={field}
                  name="channel-name"
                  value={typed}
                  readOnly={waiting}
                  placeholder={words.example}
                  autoComplete="off"
                  maxLength={NAME_MAX * 2}
                  aria-invalid={problem ? true : undefined}
                  aria-describedby={problem ? problemId : undefined}
                  onChange={(event) => setTyped(event.target.value)}
                />
                {problem ? (
                  <p key={refusals} id={problemId} role="alert" className="mt-1.5 text-body text-not-posted-foreground">
                    {problem}
                  </p>
                ) : null}
              </>
            )}
          </Field>
          <div className="flex flex-col gap-2">
            <MainButton waiting={waiting} waitingWords="Saving…">
              {words.button}
            </MainButton>
            <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={waiting || undefined} onClick={() => (waiting ? undefined : closeName())}>
              {asked.first ? 'Not now' : 'Cancel'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
