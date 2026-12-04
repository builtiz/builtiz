'use client';

import type { SocialAccount } from '@builtiz/contracts';
import { useId } from 'react';
import { NetworkIcon } from '@/components/network-mark';
import { CHOICES } from '@/lib/assistants';
import { shownName } from '@/lib/shown-name';

export interface Choice {
  canPost: boolean;
  socialAccountIds: string[];
}

/**
 * What an AI assistant may do, chosen on the permission screen and changed in Settings: the two choices as a radio
 * group with a line each, then, for posting, the social accounts it may post to as checkboxes. Native inputs, so the
 * keyboard and screen readers work as everywhere (arrows in the group, Space on a box).
 */
export function AssistantChoices({
  name,
  value,
  onChange,
  socialAccounts,
  place,
}: {
  name: string;
  value: Choice;
  onChange: (choice: Choice) => void;
  socialAccounts: readonly SocialAccount[] | null;
  /** Where it is shown: the permission screen, or Settings' dialog. Only the lines for a failed load or no accounts differ. */
  place: 'allow' | 'settings';
}) {
  const id = useId();
  const usable = socialAccounts?.filter((account) => account.state !== 'disconnected') ?? [];
  const toggle = (accountId: string, on: boolean) =>
    onChange({ ...value, socialAccountIds: on ? [...value.socialAccountIds, accountId] : value.socialAccountIds.filter((other) => other !== accountId) });
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-body font-semibold">What {name} may do</legend>
        {CHOICES.map((choice) => (
          <label
            key={String(choice.canPost)}
            className="flex cursor-pointer gap-3 rounded-lg border border-border p-3 has-[:checked]:border-primary has-[:checked]:bg-secondary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring"
          >
            <input
              type="radio"
              name={`${id}-may`}
              className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
              checked={value.canPost === choice.canPost}
              onChange={() => onChange({ ...value, canPost: choice.canPost })}
              aria-describedby={`${id}-${String(choice.canPost)}`}
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-body font-semibold">{choice.label}</span>
              <span id={`${id}-${String(choice.canPost)}`} className="text-body text-muted-foreground">
                {choice.hint}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      {value.canPost ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-body font-semibold">Social accounts {name} may post to</legend>
          {socialAccounts === null ? (
            <p className="text-body text-muted-foreground">
              {place === 'allow'
                ? "Builtiz couldn't load your social accounts. You can choose them later in Settings, under AI assistants."
                : "Builtiz couldn't load your social accounts. Close this and try again in 1 minute."}
            </p>
          ) : usable.length === 0 ? (
            <p className="text-body text-muted-foreground">
              {place === 'allow'
                ? 'No social account yet. Once you connect one, you can choose it in Settings, under AI assistants.'
                : 'No social account yet. Connect one, then choose it here.'}
            </p>
          ) : (
            usable.map((account) => (
              <label key={account.id} className="flex min-h-9 cursor-pointer items-center gap-3 rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary outline-none"
                  checked={value.socialAccountIds.includes(account.id)}
                  onChange={(event) => toggle(account.id, event.target.checked)}
                />
                <NetworkIcon network={account.network} className="size-4 shrink-0" />
                <span className="min-w-0 truncate text-body">{shownName(account)}</span>
              </label>
            ))
          )}
        </fieldset>
      ) : null}
    </div>
  );
}
