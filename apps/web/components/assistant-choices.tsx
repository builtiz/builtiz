'use client';

import { RULES } from '@builtiz/connectors/rules';
import type { SocialAccount } from '@builtiz/contracts';
import { useId } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ASSISTANT_STATS_NOTICE, canChooseAssistantPostingAccount } from '@/lib/assistant-account-access';
import { CHOICES, type COMMAND_LINE_CHOICES, SHARED_ASSISTANT_ACCESS, X_ASSISTANT_ACCESS, xAssistantAccountLabel } from '@/lib/assistants';
import { shownName } from '@/lib/shown-name';

export interface Choice {
  canPost: boolean;
  socialAccountIds: string[];
}

/**
 * What an AI assistant may do, chosen on the permission screen and changed in Settings: the two choices as a radio
 * group with a line each, then, for posting, the social accounts it may post to as checkboxes, by network. Native
 * inputs, so the keyboard and screen readers work as everywhere (arrows in the group, Space on a box). On the
 * permission screen it is not inside a form, so Enter on a choice never lets an assistant in; in Settings' Change
 * dialog Enter saves, as in any form.
 */
export function AssistantChoices({
  name,
  value,
  onChange,
  socialAccounts,
  place,
  disabled = false,
  choices = CHOICES,
}: {
  name: string;
  value: Choice;
  onChange: (choice: Choice) => void;
  socialAccounts: readonly SocialAccount[] | null;
  /** Where it is shown: the permission screen, or Settings' dialog. Only the lines for a failed load or no accounts differ. */
  place: 'allow' | 'settings';
  /** While the choice is being sent: what is sent is what was chosen. */
  disabled?: boolean;
  /** The two choices' words: an assistant's by default, or the command line's (`COMMAND_LINE_CHOICES`). */
  choices?: typeof CHOICES | typeof COMMAND_LINE_CHOICES;
}) {
  const id = useId();
  const usable = [...(socialAccounts?.filter(canChooseAssistantPostingAccount) ?? [])].sort(
    (a, b) => RULES[a.network].name.localeCompare(RULES[b.network].name) || shownName(a).localeCompare(shownName(b)),
  );
  const selectedCount = usable.filter(account => value.socialAccountIds.includes(account.id)).length;
  const allSelected = selectedCount === usable.length;
  const hasTikTok = socialAccounts?.some(account => account.network === 'tiktok' && account.state !== 'disconnected');
  const toggle = (accountId: string, on: boolean) =>
    onChange({ ...value, socialAccountIds: on ? [...value.socialAccountIds, accountId] : value.socialAccountIds.filter((other) => other !== accountId) });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled} aria-describedby={choices === CHOICES ? `${id}-shared` : undefined}>
        <legend className={place === 'settings' ? 'sr-only' : 'mb-2 text-body font-semibold [overflow-wrap:anywhere]'}>What {name} may do</legend>
        {choices === CHOICES ? (
          <p id={`${id}-shared`} className="text-body text-ink-secondary">{SHARED_ASSISTANT_ACCESS}</p>
        ) : null}
        {choices.map((choice) => (
          <label
            key={String(choice.canPost)}
            className="flex min-w-0 cursor-pointer gap-3 rounded-lg border border-border p-3 has-[:checked]:border-foreground has-[:checked]:bg-secondary"
          >
            <input
              type="radio"
              name={`${id}-may`}
              className="mt-0.5 size-4 shrink-0 accent-foreground"
              checked={value.canPost === choice.canPost}
              onChange={() => onChange({ ...value, canPost: choice.canPost })}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-body font-semibold">{choice.label}</span>
              <span className="text-body text-muted-foreground">{choice.hint}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1 text-body text-muted-foreground">
        <p>{X_ASSISTANT_ACCESS}</p>
        {choices === CHOICES ? <p>{ASSISTANT_STATS_NOTICE}</p> : null}
      </div>
      {value.canPost ? (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
          <legend className="mb-2 text-body font-semibold [overflow-wrap:anywhere]">Social accounts {name} may post to</legend>
          {usable.length > 1 ? (
            <div className="flex flex-wrap items-center justify-between gap-x-2">
              <span role="status" className="text-sm text-ink-secondary">{`${selectedCount} of ${usable.length} selected`}</span>
              <Button
                type="button"
                variant="link"
                size="sm"
                className="min-h-11 font-semibold"
                onClick={() => onChange({ ...value, socialAccountIds: allSelected ? [] : usable.map(account => account.id) })}
              >
                {allSelected ? 'Clear all' : 'Select all'}
              </Button>
            </div>
          ) : null}
          {socialAccounts === null ? (
            place === 'settings' ? (
              <p className="text-body text-muted-foreground">
                Builtiz couldn't load your social accounts, so they stay as they are. Close this and try again in 1 minute.
              </p>
            ) : null
          ) : usable.length === 0 && !hasTikTok ? (
            <p className="text-body text-muted-foreground">
              {place === 'allow'
                ? 'No social account yet. Once you connect one, you can choose it in Settings, under AI assistants.'
                : 'No social account yet. Connect one, then choose it here.'}
            </p>
          ) : (
            usable.map((account) => (
              <label
                key={account.id}
                className="flex min-h-9 min-w-0 cursor-pointer items-center gap-3 rounded-md py-1 pointer-coarse:min-h-11"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-foreground"
                  checked={value.socialAccountIds.includes(account.id)}
                  onChange={(event) => toggle(account.id, event.target.checked)}
                />
                <NetworkIcon network={account.network} className="size-4 shrink-0" />
                <span className="flex min-w-0 flex-col items-start gap-0.5 text-body [overflow-wrap:anywhere]">
                  <span>{shownName(account)}</span>
                  <span className="text-sm text-muted-foreground">{account.network === 'x' ? xAssistantAccountLabel(account.id) : RULES[account.network].name}</span>
                  {account.network === 'x' ? <span className="text-sm text-muted-foreground">Review in Builtiz</span> : null}
                  {account.state === 'needs_reconnecting' ? (
                    <Badge variant="needs-you">Needs reconnecting</Badge>
                  ) : null}
                </span>
              </label>
            ))
          )}
          {hasTikTok ? <p className="text-body text-muted-foreground">Post or schedule TikTok drafts in Builtiz.</p> : null}
          {hasTikTok && usable.length === 0 ? (
            <p className="text-body text-muted-foreground">Choose Drafts only. To allow posting, connect another network in Social accounts.</p>
          ) : null}
        </fieldset>
      ) : null}
    </div>
  );
}
