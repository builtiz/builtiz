'use client';

import type { AccountChoices, NetworkDetails } from '@builtiz/contracts';
import { TIKTOK_PHOTO_TITLE_MAX, TIKTOK_VISIBILITIES, tiktokDetailsProblem, tiktokDetailsSentence } from '@builtiz/connectors/rules';
import { useEffect, useId, useMemo, useState } from 'react';
import { Input } from '@/components/ui/input';
import { readAccountChoices, SocialAccountsProblem } from '../lib/social-accounts-api';
import { brandedLines, joinChoices, sameTikTok, tiktokWhoLabel, withChoices } from '../lib/tiktok-tab';
import { privateOnlyNote } from '../lib/network-sign-in';
import { QuietLink } from './network-rail-panels';

type Details = NonNullable<NetworkDetails['tiktok']>;

const READ_FAILED = "Builtiz couldn't read your TikTok account's choices. Try again in 1 minute.";

/**
 * TikTok's own fields, in its tab under the words, as TikTok's Content Sharing Guidelines ask: the account's nickname;
 * who can see it, read from TikTok each time and never chosen for the person; comments (Duet and Stitch are a
 * video's, and Builtiz sends TikTok photos only for now), greyed when the account turned them off; Made with AI;
 * and Disclose this post with Your brand and Branded content. The words above are the post's description.
 */
export function TikTokFields({
  details,
  accountIds,
  owner,
  privateOnly,
  waiting,
  onChange,
}: {
  /** A TikTok post of this draft is scheduled: opening the tab changes nothing (TikTok's choices were agreed with it). */
  waiting: boolean;
  details: Details;
  /** The chosen TikTok accounts: one set of choices goes to each. */
  accountIds: readonly string[];
  owner: string | null;
  /** Before TikTok approves Builtiz: the account must be private, and posts are visible only to the person. */
  privateOnly: boolean;
  onChange: (next: Details) => void;
}) {
  const ids = useId();
  const [read, setRead] = useState<{ key: string; accounts: AccountChoices[] } | { key: string; failed: string } | null>(null);
  const [tries, setTries] = useState(0);
  const key = accountIds.join(' ');
  // Disclose this post is saved with the draft, so a switch on with nothing ticked stops Schedule everywhere.
  const disclosing = details.disclose === true || details.discloseYourBrand === true || details.discloseBranded === true;

  useEffect(() => {
    if (accountIds.length === 0) return;
    let live = true;
    Promise.all(accountIds.map((id) => readAccountChoices(id, owner)))
      .then((accounts) => live && setRead({ key, accounts }))
      .catch((problem: unknown) => live && setRead({ key, failed: problem instanceof SocialAccountsProblem && problem.sentence ? problem.sentence : READ_FAILED }));
    return () => {
      live = false;
    };
    // `key` names the accounts; `tries` reads them again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, owner, tries]);

  const current = read && read.key === key ? read : null;
  const joined = useMemo(() => (current && 'accounts' in current ? joinChoices(current.accounts) : null), [current]);

  // The choices kept true to the accounts as TikTok describes them now, and the nickname shown here kept with them.
  useEffect(() => {
    if (!joined || waiting) return;
    const kept = withChoices(details, joined, accountIds);
    if (!sameTikTok(kept, details)) onChange(kept);
    // `accountIds` is named by `key`, which `joined` follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, details, onChange, waiting]);

  const set = (patch: Partial<Details>) => onChange({ ...details, ...patch });
  const problem = tiktokDetailsProblem(details, waiting ? [] : accountIds);
  const title = details.photoTitle ?? '';
  const length = title.length;

  if (accountIds.length === 0) return null;
  if (!current) {
    return (
      <div className="mt-5 border-t pt-4" aria-label="TikTok details" role="group" aria-busy="true">
        <p className="text-xs text-muted-foreground">{"Reading your TikTok account's choices…"}</p>
      </div>
    );
  }
  if ('failed' in current) {
    return (
      <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-4 text-xs text-muted-foreground" aria-label="TikTok details" role="group">
        <span>{current.failed}</span>
        <QuietLink onClick={() => setTries((n) => n + 1)}>Try again</QuietLink>
      </div>
    );
  }
  if (!joined) return null;

  const offered = TIKTOK_VISIBILITIES.filter((one) => joined.visibilities.includes(one));
  const branded = brandedLines(details, offered);
  const row = 'flex cursor-pointer items-center gap-2 text-body pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring rounded-md has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground';
  return (
    <div className="mt-5 flex flex-col gap-4 border-t pt-4" aria-label="TikTok details" role="group">
      <p className="text-body">
        <span className="text-muted-foreground">Posts to TikTok as </span>
        <span className="font-semibold">{joined.nicknames.join(', ')}</span>
      </p>
      {privateOnly && !joined.mustBePrivate ? <p className="text-xs text-muted-foreground">{privateOnlyNote('tiktok')}</p> : null}

      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <label htmlFor={`${ids}-title`} className="text-body font-semibold">
            Photo title
          </label>
          <span id={`${ids}-count`} className={length > TIKTOK_PHOTO_TITLE_MAX ? 'text-xs text-not-posted-foreground tabular-nums' : 'text-xs text-muted-foreground tabular-nums'}>{`${length} of ${TIKTOK_PHOTO_TITLE_MAX}`}</span>
        </div>
        <Input id={`${ids}-title`} value={title} maxLength={TIKTOK_PHOTO_TITLE_MAX * 2} placeholder="Optional" onChange={(event) => set({ photoTitle: event.target.value })} aria-describedby={`${ids}-count ${ids}-about`} />
        <p id={`${ids}-about`} className="text-xs text-muted-foreground">
          {"The words above are the post's description."}
        </p>
      </div>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="text-body font-semibold">Who can see it</legend>
        {joined.mustBePrivate ? (
          <p className="text-xs text-muted-foreground">{'Until TikTok approves Builtiz, Builtiz can post only to a private TikTok account. Turn on "Private account" in the TikTok app, then choose here.'}</p>
        ) : (
          <div className="flex flex-col gap-y-1">
            {offered.map((one) => (
              <label key={one} className={row}>
                <input
                  type="radio"
                  name={`${ids}-who`}
                  value={one}
                  className="size-4 accent-foreground outline-none"
                  checked={details.visibility === one}
                  // "Branded content visibility cannot be set to private."
                  disabled={one === 'SELF_ONLY' && details.discloseBranded === true}
                  onChange={() => set({ visibility: one })}
                />
                {tiktokWhoLabel(one)}
              </label>
            ))}
            {branded.onlyYouNote ? <p className="text-xs text-muted-foreground">{branded.onlyYouNote}</p> : null}
          </div>
        )}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label className={`${row} font-semibold`}>
          <input type="checkbox" className="size-4 accent-foreground outline-none" checked={details.allowComments === true} disabled={joined.commentsOff} onChange={(event) => set({ allowComments: event.target.checked })} />
          Allow comments
        </label>
        {joined.commentsOff ? <p className="text-xs text-muted-foreground">Comments are off for this account in TikTok.</p> : null}
      </div>

      <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-foreground outline-none" checked={details.madeWithAi === true} onChange={(event) => set({ madeWithAi: event.target.checked })} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body font-semibold">Made with AI</span>
          <span className="text-xs text-muted-foreground">Tick it when the post shows realistic people, places or events made or changed with AI. TikTok labels it.</span>
        </span>
      </label>

      <fieldset className="flex flex-col gap-1.5">
        <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-foreground outline-none"
            checked={disclosing}
            onChange={(event) => set(event.target.checked ? { disclose: true } : { disclose: false, discloseYourBrand: false, discloseBranded: false })}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-body font-semibold">Disclose this post</span>
            <span className="text-xs text-muted-foreground">Tick it when the post promotes you, a brand, a product or a service.</span>
          </span>
        </label>
        {disclosing ? (
          <div className="flex flex-col gap-y-1 pl-7">
            <label className={row}>
              <input type="checkbox" className="size-4 accent-foreground outline-none" checked={details.discloseYourBrand === true} onChange={(event) => set({ discloseYourBrand: event.target.checked })} />
              <span>
                Your brand <span className="text-xs text-muted-foreground">· TikTok labels it Promotional content</span>
              </span>
            </label>
            <label className={row}>
              <input
                type="checkbox"
                className="size-4 accent-foreground outline-none"
                checked={details.discloseBranded === true}
                // Greyed only to tick: one ticked earlier can always be unticked.
                disabled={branded.brandedOff && details.discloseBranded !== true}
                onChange={(event) => set({ discloseBranded: event.target.checked })}
              />
              <span>
                Branded content <span className="text-xs text-muted-foreground">· TikTok labels it Paid partnership</span>
              </span>
            </label>
            {branded.brandedNote ? <p className="text-xs text-muted-foreground">{branded.brandedNote}</p> : null}
          </div>
        ) : null}
      </fieldset>

      {problem ? <p className="text-xs text-muted-foreground">{tiktokDetailsSentence(problem).reason}</p> : null}
    </div>
  );
}
