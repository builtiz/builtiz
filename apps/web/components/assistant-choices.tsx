'use client';

import { RULES } from '@builtiz/connectors/rules';
import type { SocialAccount } from '@builtiz/contracts';
import { useId } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { Badge } from '@/components/ui/badge';
import { CHOICES, type COMMAND_LINE_CHOICES } from '@/lib/assistants';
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
  const usable = [...(socialAccounts?.filter((account) => account.state !== 'disconnected') ?? [])].sort(
    (a, b) => RULES[a.network].name.localeCompare(RULES[b.network].name) || shownName(a).localeCompare(shownName(b)),
  );
  const toggle = (accountId: string, on: boolean) =>
    onChange({ ...value, socialAccountIds: on ? [...value.socialAccountIds, accountId] : value.socialAccountIds.filter((other) => other !== accountId) });
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={disabled}>
        <legend className="mb-2 text-body font-semibold [overflow-wrap:anywhere]">What {name} may do</legend>
        {choices.map((choice) => (
          <label
            key={String(choice.canPost)}
            className="flex min-w-0 cursor-pointer gap-3 rounded-lg border border-border p-3 has-[:checked]:border-foreground has-[:checked]:bg-secondary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={`${id}-may`}
              className="mt-0.5 size-4 shrink-0 accent-foreground outline-none"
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
      {value.canPost ? (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={disabled}>
          <legend className="mb-2 text-body font-semibold [overflow-wrap:anywhere]">Social accounts {name} may post to</legend>
          {socialAccounts === null ? (
            <p className="text-body text-muted-foreground">
              {place === 'allow'
                ? "Builtiz couldn't load your social accounts. You can choose them later in Settings, under AI assistants."
                : "Builtiz couldn't load your social accounts, so they stay as they are. Close this and try again in 1 minute."}
            </p>
          ) : usable.length === 0 ? (
            <p className="text-body text-muted-foreground">
              {place === 'allow'
                ? 'No social account yet. Once you connect one, you can choose it in Settings, under AI assistants.'
                : 'No social account yet. Connect one, then choose it here.'}
            </p>
          ) : (
            usable.map((account) => (
              <label
                key={account.id}
                className="flex min-h-9 min-w-0 cursor-pointer items-center gap-3 rounded-md pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-foreground outline-none"
                  checked={value.socialAccountIds.includes(account.id)}
                  onChange={(event) => toggle(account.id, event.target.checked)}
                />
                <NetworkIcon network={account.network} className="size-4 shrink-0" />
                <span className="min-w-0 truncate text-body">
                  <span className="sr-only">{RULES[account.network].name} · </span>
                  {shownName(account)}
                </span>
                {account.state === 'needs_reconnecting' ? (
                  <Badge variant="needs-you" className="shrink-0">
                    Needs reconnecting
                  </Badge>
                ) : null}
              </label>
            ))
          )}
        </fieldset>
      ) : null}
    </div>
  );
}
