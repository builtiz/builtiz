'use client';

import type { AccountChoices, NetworkDetails } from '@builtiz/contracts';
import { TIKTOK_PHOTO_TITLE_MAX, tiktokDetailsProblem, tiktokDetailsSentence } from '@builtiz/connectors/rules';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { fieldOf, shownAsWrong, type DetailsField } from '../lib/details-fields';
import { focusField } from './youtube-fields';
import { readAccountChoices, SocialAccountsProblem } from '../lib/social-accounts-api';
import { brandedLines, fieldToFix, joinChoices, sameTikTok, tiktokWhoLabel, withChoices } from '../lib/tiktok-tab';
import { privateOnlyNote } from '../lib/network-sign-in';
import { QuietLink } from './network-rail-panels';

type Details = NonNullable<NetworkDetails['tiktok']>;

const READ_FAILED = "Builtiz couldn't read your TikTok account's choices. Try again in 1 minute.";

/**
 * TikTok's own fields, in its tab under the words, as TikTok's Content Sharing Guidelines ask: the account's nickname;
 * who can see it, read from TikTok each time and never chosen for the person; comments (Duet and Stitch are a
 * video's, and Builtiz sends TikTok photos only for now), greyed when the account turned them off; Made with AI;
 * and Disclose this post with Your brand and Branded content. The words above are the post's description.
 *
 * What stops Schedule is said under the field it is about and tied to it, as in YouTube's tab (`YoutubeFields`):
 * `ask` changes when Schedule is refused for these choices or "Choose" is pressed, and the keyboard goes there once
 * the account's choices are read.
 */
export function TikTokFields({
  details,
  accountIds,
  owner,
  privateOnly,
  waiting,
  ask = 0,
  onAsked,
  onNothingToFix,
  stillAsked,
  onChange,
  onAvailability,
}: {
  /** Changes when the keyboard is to go to the field that stops Schedule. */
  ask?: number;
  /** The request was taken: a tab opened again later does not take it twice. */
  onAsked?: () => void;
  /** The request found nothing left to fix (fixed meanwhile): the keyboard goes back to Schedule. */
  onNothingToFix?: () => void;
  /** False once the person has moved the keyboard elsewhere since the request: it is then dropped, never acted on. */
  stillAsked?: () => boolean;
  /** A TikTok post of this draft is scheduled: opening the tab changes nothing (TikTok's choices were agreed with it). */
  waiting: boolean;
  details: Details;
  /** The chosen TikTok accounts: one set of choices goes to each. */
  accountIds: readonly string[];
  owner: string | null;
  /** Before TikTok approves Builtiz: the account must be private, and posts are visible only to the person. */
  privateOnly: boolean;
  onChange: (next: Details) => void;
  onAvailability: (ids: readonly string[], issue: string | null) => void;
}) {
  const ids = useId();
  const [read, setRead] = useState<{ key: string; accounts: AccountChoices[] } | { key: string; failed: string } | null>(null);
  const [tries, setTries] = useState(0);
  // While Try again reads once more: the failure stays drawn (and its button keeps the keyboard), and the status line
  // says it is reading, so the same failure a second time is heard again.
  const [retrying, setRetrying] = useState(false);
  const retryFrom = useRef<Element | null>(null);
  const refresh = () => {
    if (retrying) return;
    retryFrom.current = document.activeElement;
    setRetrying(true);
    setTries((n) => n + 1);
  };
  const key = accountIds.join(' ');
  // Disclose this post is saved with the draft, so a switch on with nothing ticked stops Schedule everywhere.
  const disclosing = details.disclose === true || details.discloseYourBrand === true || details.discloseBranded === true;

  useEffect(() => {
    if (accountIds.length === 0) return;
    let live = true;
    Promise.all(accountIds.map((id) => readAccountChoices(id, owner)))
      .then((accounts) => live && setRead({ key, accounts }))
      .catch((problem: unknown) => live && setRead({ key, failed: problem instanceof SocialAccountsProblem && problem.sentence ? problem.sentence : READ_FAILED }))
      .finally(() => live && setRetrying(false));
    return () => {
      live = false;
    };
    // `key` names the accounts; `tries` reads them again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, owner, tries]);

  const current = read && read.key === key ? read : null;
  const joined = useMemo(() => (current && 'accounts' in current ? joinChoices(current.accounts) : null), [current]);

  // A failed or interrupted check must not make a saved audience look ready.
  // Keep the choice in the draft so a successful retry can restore it.
  useEffect(() => {
    if (!accountIds.length || waiting) return;
    const issue = !current || retrying
      ? 'Finish checking your account in the TikTok tab.'
      : 'failed' in current
        ? 'Check your account again in the TikTok tab.'
        : joined?.mustBePrivate
          ? 'Check your private account in the TikTok tab.'
          : !joined?.visibilities.length
            ? 'Check audience choices in the TikTok tab.'
            : null;
    onAvailability(accountIds, issue);
  }, [accountIds, current, joined, retrying, waiting, onAvailability]);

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

  const [asked, setAsked] = useState(false);
  const fields = useRef<Partial<Record<DetailsField, HTMLElement | null>>>({});
  // When the retry control disappears, move its keyboard focus to the new picker.
  // Someone who has already moved to another field keeps their place.
  useEffect(() => {
    const trigger = retryFrom.current;
    if (!trigger || !current || retrying) return;
    retryFrom.current = null;
    if (!trigger.isConnected && document.activeElement === document.body && joined) focusField(fields.current.visibility);
  }, [current, joined, retrying]);

  const handled = useRef(0);
  useEffect(() => {
    // Waits for the account's choices: the fields are drawn only then.
    if (ask === 0 || ask === handled.current || !joined) return;
    handled.current = ask;
    setAsked(true);
    onAsked?.();
    if (stillAsked && !stillAsked()) return;
    // The problem as it is once the tab has kept the choices true to the accounts: another account's choices are
    // rewritten in this same draw, and a line about to go cannot hold the keyboard.
    const field = fieldToFix(details, joined, accountIds, waiting);
    if (field) focusField(fields.current[field]);
    else onNothingToFix?.();
    // Once per request, when the fields are there; the choices are read as they are at that moment.
  }, [ask, joined, details, accountIds, waiting, onAsked, stillAsked, onNothingToFix]);

  if (accountIds.length === 0) return null;
  // One status line, mounted from the first draw and kept while the tab changes from loading to failed to filled, so
  // a screen reader hears each change of its words (a region mounted with its words is often not read).
  const status = (
    <p role="status" className="sr-only">
      {!current || retrying ? "Reading your TikTok account's choices…" : 'failed' in current ? current.failed : ''}
    </p>
  );
  if (!current) {
    // The fields' own shape while TikTok answers, so nothing under the tab jumps when they arrive.
    return (
      <>
      {status}
      <div className="mt-5 flex flex-col gap-4 border-t pt-4" aria-label="TikTok details" role="group" aria-busy="true">
        <p aria-hidden="true" className="text-xs text-muted-foreground">{"Reading your TikTok account's choices…"}</p>
        <div aria-hidden="true" className="flex flex-col gap-1.5">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-full rounded-lg pointer-coarse:h-11" />
        </div>
        <div aria-hidden="true" className="flex flex-col gap-2">
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-36" />
          <Skeleton className="h-4 w-32" />
        </div>
        <Skeleton aria-hidden="true" className="h-4 w-32" />
        <Skeleton aria-hidden="true" className="h-9 w-full" />
        <Skeleton aria-hidden="true" className="h-9 w-full" />
      </div>
      </>
    );
  }
  if ('failed' in current) {
    return (
      <>
      {status}
      <div className="mt-5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-4 text-xs" aria-label="TikTok details" role="group">
        <span aria-hidden="true" className="text-not-posted-foreground">
          {current.failed}
        </span>
        <QuietLink onClick={refresh}>{retrying ? 'Checking…' : 'Try again'}</QuietLink>
      </div>
      </>
    );
  }
  if (!joined) return null;

  const offered = joined.mustBePrivate ? [] : joined.visibilities;
  const branded = brandedLines(details, offered);
  const row = 'flex w-fit cursor-pointer items-center gap-2 text-body pointer-coarse:min-h-11 rounded-md has-[:disabled]:cursor-not-allowed has-[:disabled]:text-muted-foreground';
  const at = problem ? fieldOf({ network: 'tiktok', problem }) : null;
  const wrong = problem !== null && shownAsWrong(problem, asked);
  const problemId = `${ids}-problem`;
  const line = (field: DetailsField) =>
    problem && at === field ? (
      <p
        id={problemId}
        // With no one field to change, the keyboard comes to the sentence itself.
        tabIndex={field === 'group' ? -1 : undefined}
        ref={(node) => {
          if (field === 'group') fields.current.group = node;
        }}
        className={`text-xs ${wrong ? 'text-not-posted-foreground' : 'text-muted-foreground'}`}
      >
        {tiktokDetailsSentence(problem).reason}
      </p>
    ) : null;
  const invalid = (field: DetailsField) => (at === field && wrong ? true : undefined);
  const describedBy = (field: DetailsField, ...more: Array<string | null | false>) => [at === field ? problemId : null, ...more].filter(Boolean).join(' ') || undefined;
  return (
    <>
    {status}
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
        <Input
          id={`${ids}-title`}
          ref={(node) => {
            fields.current.title = node;
          }}
          value={title}
          maxLength={TIKTOK_PHOTO_TITLE_MAX * 2}
          placeholder="Optional"
          onChange={(event) => set({ photoTitle: event.target.value })}
          aria-invalid={invalid('title')}
          aria-describedby={describedBy('title', `${ids}-count`, `${ids}-about`)}
        />
        {line('title')}
        <p id={`${ids}-about`} className="text-xs text-muted-foreground">
          {"The words above are the post's description."}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <span id={`${ids}-who-label`} className="text-body font-semibold">
          Who can see it
        </span>
        {offered.length === 0 ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <p
              tabIndex={-1}
              ref={(node) => { fields.current.visibility = node; }}
              className="text-muted-foreground"
            >
              {joined.mustBePrivate
                ? 'For now, TikTok requires a private account. If you turn on “Private account” in TikTok, check again here.'
                : accountIds.length > 1
                  ? 'These TikTok accounts have no audience in common. Choose one account or check again later.'
                  : 'TikTok has no audience choices for this account right now. Check again later.'}
            </p>
            <QuietLink onClick={refresh}>{retrying ? 'Checking…' : 'Check again'}</QuietLink>
          </div>
        ) : (
          <>
            <NativeSelect
              ref={(node) => { fields.current.visibility = node; }}
              aria-labelledby={`${ids}-who-label`}
              aria-required="true"
              aria-invalid={invalid('visibility')}
              aria-describedby={describedBy('visibility', branded.onlyYouNote && `${ids}-only-you`)}
              value={details.visibility && offered.includes(details.visibility) ? details.visibility : ''}
              onChange={(event) => {
                const visibility = offered.find((choice) => choice === event.target.value);
                if (visibility) set({ visibility });
              }}
            >
              <option value="" disabled>Choose an audience</option>
              {offered.map((one) => (
                <option key={one} value={one} disabled={one === 'SELF_ONLY' && details.discloseBranded === true}
                  title={one === 'SELF_ONLY' ? branded.onlyYouNote ?? undefined : undefined}>
                  {tiktokWhoLabel(one)}
                </option>
              ))}
            </NativeSelect>
            {branded.onlyYouNote ? (
              <p id={`${ids}-only-you`} className="text-xs text-muted-foreground">
                {branded.onlyYouNote}
              </p>
            ) : null}
            {line('visibility')}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label className={`${row} font-semibold`}>
          <input type="checkbox" className="size-4 accent-foreground" checked={details.allowComments === true} disabled={joined.commentsOff} onChange={(event) => set({ allowComments: event.target.checked })} />
          Allow comments
        </label>
        {joined.commentsOff ? <p className="text-xs text-muted-foreground">Comments are off for this account in TikTok.</p> : null}
      </div>

      <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-foreground" checked={details.madeWithAi === true} onChange={(event) => set({ madeWithAi: event.target.checked })} />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-body font-semibold">Made with AI</span>
          <span className="text-xs text-muted-foreground">Tick it when the post shows realistic people, places or events made or changed with AI. TikTok labels it.</span>
        </span>
      </label>

      <div className="flex flex-col gap-1.5">
        <label className="flex min-w-0 cursor-pointer items-start gap-3 rounded-md pointer-coarse:min-h-11">
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 accent-foreground"
            checked={disclosing}
            onChange={(event) => set(event.target.checked ? { disclose: true } : { disclose: false, discloseYourBrand: false, discloseBranded: false })}
          />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-body font-semibold">
              Disclose this post
            </span>
            <span className="text-xs text-muted-foreground">Tick it when the post promotes you, a brand, a product or a service.</span>
          </span>
        </label>
        {disclosing ? (
          <div
            role="group"
            ref={(node) => {
              fields.current.disclose = node;
            }}
            aria-label="What to disclose"
            className="flex flex-col gap-y-1 pl-7"
          >
            <label className={row}>
              <input type="checkbox" className="size-4 accent-foreground" aria-invalid={invalid('disclose')} aria-describedby={describedBy('disclose')} checked={details.discloseYourBrand === true} onChange={(event) => set({ discloseYourBrand: event.target.checked })} />
              Your brand
            </label>
            <label className={row}>
              <input
                type="checkbox"
                className="size-4 accent-foreground"
                aria-invalid={invalid('disclose')}
                aria-describedby={describedBy('disclose')}
                checked={details.discloseBranded === true}
                // Greyed only to tick: one ticked earlier can always be unticked.
                disabled={branded.brandedOff && details.discloseBranded !== true}
                onChange={(event) => set({ discloseBranded: event.target.checked })}
              />
              Branded content
            </label>
            <p role="status" className="text-xs text-muted-foreground">
              {details.discloseBranded ? 'TikTok will label this photo “Paid partnership”.'
                : details.discloseYourBrand ? 'TikTok will label this photo “Promotional content”.' : null}
            </p>
            {branded.brandedNote ? <p className="text-xs text-muted-foreground">{branded.brandedNote}</p> : null}
          </div>
        ) : null}
        {line('disclose')}
      </div>

      {line('group')}
    </div>
    </>
  );
}
