'use client';

import { readMarks, RULES } from '@builtiz/connectors/rules';
import { REVIEW_ACCESS_LABELS, reviewAccessPath } from '@builtiz/contracts';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { send, xAssistantAccountLabel } from '@/lib/assistants';
import { matchesFreshReview, matchesReview, type ReviewedPost, type ReviewRequest } from '@/lib/review-request';
import { shownName } from '@/lib/shown-name';
import { repeatedTimeOffset } from '@/lib/schedule-times';
import { NetworkIcon } from './network-mark';
import { Marked } from './previews/preview-card';
import { PreviewImages } from './previews/preview-images';
import { Button } from './ui/button';

function when(review: ReviewedPost) {
  if (review.mode === 'now') return 'Post after a 5-minute undo period';
  if (!review.publishAt) return 'Choose a time in the draft';
  try {
    const zone = review.timeZone ?? 'UTC';
    const at = Date.parse(review.publishAt);
    const offset = repeatedTimeOffset(at, zone);
    const local = new Intl.DateTimeFormat('en-US', { timeZone: zone, dateStyle: 'full', timeStyle: 'short' }).format(at);
    return `${local}${offset ? ` (${offset})` : ''} · ${zone}`;
  } catch {
    return new Date(review.publishAt).toUTCString();
  }
}

function ReviewAttachment({ file, index }: { file: ReviewedPost['destinations'][number]['media'][number]; index: number }) {
  const [failed, setFailed] = useState(false);
  const kind = file.kind === 'video' ? 'video' : 'image';
  const label = `${kind === 'video' ? 'Video' : 'Image'} ${index + 1}`;
  const alt = file.alt?.trim() ? file.alt : undefined;
  const url = `/api/media/${file.id}/file`;
  return (
    <li className="flex items-center gap-3 text-sm">
      {failed ? (
        <div className="flex size-16 shrink-0 items-center justify-center rounded-lg border bg-muted px-1 text-center text-xs text-ink-secondary">Preview unavailable</div>
      ) : (
        <div className="w-16 shrink-0 [&_[data-preview-images]]:mt-0 [&_img]:size-16 [&_img]:object-contain" onErrorCapture={() => setFailed(true)}>
          <PreviewImages images={[{
            id: file.id, kind, url, smallUrl: `/api/media/${file.id}/small`,
            description: alt ?? (kind === 'video' ? label : `${label}, no description`),
            width: 0, height: 0, contentType: '', bytes: 0,
          }]} />
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1">
        <a href={url} target="_blank" rel="noopener noreferrer" className="self-start text-link underline">{label}</a>
        <span aria-hidden={alt && !failed ? true : undefined} className="min-w-0 text-ink-secondary [overflow-wrap:anywhere]">
          {alt || (kind === 'video' ? 'Open video' : 'No image description')}
        </span>
      </div>
    </li>
  );
}

function DestinationPreview({ destination: d, assistantId }: { destination: ReviewedPost['destinations'][number]; assistantId: string }) {
  if (!d.network) return <p role="alert" className="rounded-xl border p-4">{d.blockers.join(' ') || 'Account unavailable'}</p>;
  // A feed can fold a long post. The approval screen must always show its entire contents.
  const words = d.text ?? '';
  const shown = RULES[d.network].marks === 'kept' || (d.network === 'telegram' && d.formatted)
    ? readMarks(words) : { text: words, entities: [] };
  const account = { id: d.socialAccountId, handle: d.handle ?? '', name: d.name ?? '', avatarUrl: null, network: d.network };
  const title = typeof d.youtube?.videoTitle === 'string' ? d.youtube.videoTitle : undefined;
  return (
    <section className="min-w-0 rounded-xl border p-3 sm:p-4">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <NetworkIcon network={d.network} className="size-4 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{RULES[d.network].name} · {shownName(account)}
          {d.network === 'linkedin' && !d.handle ? ' · Personal profile' : null}
          {d.network === 'telegram' && !d.handle ? ' · Saved as private' : null}
        </span>
      </h3>
      {d.network === 'x' ? <p className="mb-3 text-sm text-ink-secondary">{xAssistantAccountLabel(d.socialAccountId)}</p> : null}
      <p className="mb-3 text-sm text-ink-secondary [overflow-wrap:anywhere]">Audience · {['telegram', 'discord'].includes(d.network) ? "We don't know yet" : d.audience ?? "We don't know yet"}</p>
      {d.network === 'telegram' ? (
        <p className="mb-3 text-sm text-ink-secondary">Check current visibility in Telegram.</p>
      ) : null}
      {d.network === 'discord' ? (
        <p className="mb-3 text-sm text-ink-secondary">Check who can view this channel in Discord.</p>
      ) : null}
      {d.telegramChatTitle ? (
        <p className="mb-3 text-sm text-ink-secondary [overflow-wrap:anywhere]">Title in Telegram · {d.telegramChatTitle}</p>
      ) : null}
      {d.network === 'youtube' ? (
        <div className="mb-3 text-sm">
          <p className="font-semibold [overflow-wrap:anywhere]">{title?.trim() || 'Video title missing'}</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt className="text-ink-secondary">Visibility</dt>
            <dd className="font-semibold capitalize">{typeof d.youtube?.visibility === 'string' ? d.youtube.visibility : 'Choose visibility'}</dd>
            <dt className="text-ink-secondary">Made for kids</dt>
            <dd>{typeof d.youtube?.madeForKids === 'boolean' ? d.youtube.madeForKids ? 'Yes' : 'No' : 'Choose an audience'}</dd>
            <dt className="text-ink-secondary">Altered or synthetic content</dt>
            <dd>{d.youtube?.madeWithAi ? 'Yes' : 'No'}</dd>
          </dl>
        </div>
      ) : null}
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]"><Marked {...shown} /></p>
      {d.media.length > 0 ? (
        <ol aria-label="Attachments" className="mt-3 flex flex-col gap-2">
          {d.media.map((file, index) => <ReviewAttachment key={file.id} file={file} index={index} />)}
        </ol>
      ) : null}
      {d.blockers.map((reason, index) => <p key={index} className="mt-2 text-sm text-not-posted-foreground">{reason}</p>)}
      {d.blockers.length > 0 && d.accessActions?.length ? (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
          {d.accessActions.map(({ kind }) => (
            <Link key={kind} href={reviewAccessPath(kind, assistantId, d.socialAccountId)} className="text-sm font-semibold text-link underline">
              {REVIEW_ACCESS_LABELS[kind]}
            </Link>
          ))}
        </div>
      ) : null}
    </section>
  );
}

const isReceipt = (v: unknown): v is { sentence: string } =>
  !!v && typeof v === 'object' && 'sentence' in v && typeof v.sentence === 'string' && !!v.sentence;

function reviewAddress(input: ReviewRequest) {
  const params = new URLSearchParams({
    assistant: input.assistant,
    mode: input.mode,
    snapshot: input.snapshot,
  });
  if (input.revision !== undefined) params.set('revision', String(input.revision));
  for (const id of input.socialAccountIds) params.append('destination', id);
  if (input.scope) params.set('scope', input.scope);
  if (input.publishAt) params.set('at', input.publishAt);
  return `/drafts/${input.draftId}/review?${params}`;
}

export function ReviewPost({ input }: { input: ReviewRequest }) {
  const [review, setReview] = useState<ReviewedPost>();
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [canReviewAgain, setCanReviewAgain] = useState(false);
  const [currentInput, setCurrentInput] = useState(input);
  const lock = useRef(false);
  const reviewLock = useRef(false);
  const inputGeneration = useRef(0);
  const mounted = useRef(true);
  const focusAfterRefresh = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    let active = true;
    const generation = ++inputGeneration.current;
    lock.current = false;
    reviewLock.current = false;
    setBusy(false);
    setNotice('');
    setCanReviewAgain(false);
    setReview(undefined);
    setCurrentInput(input);
    void send('POST', 'assistants/review', (v): v is ReviewedPost => matchesReview(v, input), input).then(result => {
      if (!active || generation !== inputGeneration.current) return;
      if (result.kind === 'ok') {
        const next = input.mode === 'schedule' && input.publishAt === undefined && result.value.publishAt
          ? { ...input, publishAt: result.value.publishAt }
          : input;
        setCurrentInput(next);
        setReview(result.value);
        setCanReviewAgain(false);
        if (next !== input) window.history.replaceState(null, '', reviewAddress(next));
      } else {
        setNotice(result.kind === 'refused' ? result.message : 'This review could not load. Open the draft to check it.');
        setCanReviewAgain(true);
      }
    });
    return () => { active = false; };
  }, [input]);
  useEffect(() => {
    if (!review || !focusAfterRefresh.current) return;
    focusAfterRefresh.current = false;
    heading.current?.focus();
  }, [review]);
  async function confirm() {
    if (lock.current || !review?.ready || !review.confirmation) return;
    lock.current = true;
    setBusy(true);
    const generation = inputGeneration.current;
    const result = await send('POST', 'assistants/confirm-review', isReceipt, { ...currentInput, snapshot: review.confirmation });
    if (!mounted.current || generation !== inputGeneration.current) return;
    setNotice(result.kind === 'ok' ? result.value.sentence : result.kind === 'refused' ? result.message :
      'Builtiz lost the reply. Check the draft or Calendar before you try again.');
    setCanReviewAgain(result.kind === 'refused');
    setReview(undefined);
    setBusy(false);
  }
  async function reviewAgain() {
    if (reviewLock.current) return;
    reviewLock.current = true;
    setBusy(true);
    const generation = inputGeneration.current;
    const recoveryInput = currentInput;
    const { snapshot: _snapshot, revision: _revision, ...fresh } = recoveryInput;
    const result = await send('POST', 'assistants/review', (v): v is ReviewedPost => matchesFreshReview(v, recoveryInput), fresh);
    if (!mounted.current || generation !== inputGeneration.current) return;
    if (result.kind === 'ok') {
      const next = {
        ...recoveryInput, snapshot: result.value.snapshot, revision: result.value.revision,
        ...(recoveryInput.mode === 'schedule' && recoveryInput.publishAt === undefined && result.value.publishAt
          ? { publishAt: result.value.publishAt }
          : {}),
      };
      lock.current = false;
      focusAfterRefresh.current = true;
      setCurrentInput(next);
      setReview(result.value);
      setNotice('Review updated. Check the latest version before confirming.');
      setCanReviewAgain(false);
      window.history.replaceState(null, '', reviewAddress(next));
    } else {
      setNotice(result.kind === 'refused' ? result.message : 'This review could not load. Open the draft to check it.');
    }
    setBusy(false);
    reviewLock.current = false;
  }
  const edit = <Link className="text-sm font-semibold text-link underline" href={`/drafts/${input.draftId}`}>Open draft</Link>;
  if (!review) return (
    <section className="flex max-w-column flex-col items-start gap-3 rounded-2xl bg-card p-5 shadow-card">
      <p role="status" className="[overflow-wrap:anywhere]">{notice || 'Checking the draft and accounts…'}</p>
      {notice ? (
        <div className="flex flex-wrap items-center gap-4">
          {canReviewAgain ? <Button disabled={busy} onClick={reviewAgain}>{busy ? 'Checking…' : 'Review again'}</Button> : null}
          {edit}
          <Link className="text-sm font-semibold text-link underline" href="/calendar">View Calendar</Link>
        </div>
      ) : null}
    </section>
  );
  const count = review.destinations.length;
  return (
    <article className="flex max-w-column flex-col gap-4 rounded-2xl bg-card p-4 shadow-card sm:p-6">
      {notice ? <p role="status" className="[overflow-wrap:anywhere]">{notice}</p> : null}
      <header className="flex flex-col gap-1">
        <h2 ref={heading} tabIndex={-1} className="text-lg font-semibold [overflow-wrap:anywhere]">{review.title || 'Untitled post'}</h2>
        <p className="text-sm text-ink-secondary">{count} {count === 1 ? 'account' : 'accounts'} · {when(review)}</p>
        {review.destinations.some(destination => destination.network === 'x') ? (
          <p className="mt-2 text-sm text-ink-secondary">Check the X account, post and delivery time here before confirming.</p>
        ) : null}
        {!review.ready ? <p className="mt-2 font-semibold">Check the draft before posting</p> : null}
        {review.blockers.map((reason, i) => <p key={i} className="text-sm text-not-posted-foreground">{reason}</p>)}
      </header>
      {review.destinations.map(d => <DestinationPreview key={d.socialAccountId} destination={d} assistantId={input.assistant} />)}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        {edit}
        {review.ready ? <Button disabled={busy} onClick={confirm}>{busy ? 'Confirming…' : review.mode === 'now' ? 'Confirm and post' : 'Confirm schedule'}</Button> : null}
      </div>
    </article>
  );
}
