"use client";

import type { ApprovalDraft, SocialAccount } from "@builtiz/contracts";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { NetworkIcon } from "@/components/network-mark";
import { ScheduleSheet } from "@/components/schedule-sheet-lazy";
import { Section, SectionBody, SectionHeader } from "@/components/section";
import { CardMessage } from "@/components/sign-in/pieces";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  approveItems,
  approveLabel,
  cancelMany,
  listApprovals,
  nothingReady,
  postsMade,
  resultWords,
  postsBack,
  rowProblem,
  scheduleMany,
  startingAt,
  undoneWords,
} from "@/lib/approvals";
import { rowWords, zoneSentence } from "@/lib/schedule-times";
import { theSession } from "@/lib/session-store";
import { shownName } from "@/lib/shown-name";
import { listSocialAccounts } from "@/lib/social-accounts-api";
import { ensureZone, useTimeZone } from "@/lib/time-zone";
import { say } from "@/lib/toasts";

const UNREACHABLE =
  "Builtiz couldn't do this right now. Nothing was scheduled. Try again in 1 minute.";
/** How long the Undo of Approve all stays: as long as a post's own Undo. */
const UNDO_MS = 30_000;

/**
 * Approvals: the drafts AI assistants wrote, each with where it posts and its proposed time, and one button that
 * schedules them all. Made for a phone first: the button stays at the foot of the screen, in reach of a thumb. Each
 * draft can be skipped for this press, opened to edit, or given another time. One Undo moves the whole batch back.
 * All its rules are in lib/approvals.ts.
 */
export function Approvals() {
  const { account, saved, shown: zone } = useTimeZone();
  const [drafts, setDrafts] = useState<ApprovalDraft[] | null | undefined>(
    undefined,
  );
  const [total, setTotal] = useState(0);
  const [accounts, setAccounts] = useState<SocialAccount[] | null>(null);
  const [times, setTimes] = useState<Map<string, number | null>>(new Map());
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [problems, setProblems] = useState<Map<string, string>>(new Map());
  const [choosing, setChoosing] = useState<ApprovalDraft | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const opener = useRef<HTMLElement | null>(null);

  const load = useCallback(async () => {
    const [list, social] = await Promise.all([
      listApprovals(),
      listSocialAccounts()
        .then((answer) => answer.accounts)
        .catch(() => null),
    ]);
    if (list.kind !== "ok") {
      if (list.kind !== "signed_out") setDrafts(null);
      return;
    }
    const at = Date.now();
    setNow(at);
    setDrafts(list.value.drafts);
    setTotal(list.value.total);
    setAccounts(social);
    // A time the person already chose here is kept; a new draft starts at the time its assistant proposed.
    setTimes(
      (before) =>
        new Map(
          list.value.drafts.map((draft) => [
            draft.id,
            before.has(draft.id)
              ? (before.get(draft.id) ?? null)
              : startingAt(draft, at),
          ]),
        ),
    );
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);
  // The clock moves on: a time that passes while the screen is open is caught before the press.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const items = useMemo(
    () => (drafts ? approveItems(drafts, times, skipped, now) : []),
    [drafts, times, skipped, now],
  );

  const approve = async () => {
    if (waiting || !drafts) return;
    const at = Date.now();
    setNow(at);
    const ready = approveItems(drafts, times, skipped, at);
    if (ready.length === 0) {
      say(
        nothingReady(
          drafts.length,
          drafts.filter((draft) => skipped.has(draft.id)).length,
        ),
        { tone: "first" },
      );
      return;
    }
    setWaiting(true);
    // The first post scheduled gives the account its time zone, as Schedule does.
    try {
      await ensureZone(account, saved);
    } catch {
      // Not saved now: the next Schedule saves it. The times sent carry their own offset.
    }
    const answer = await scheduleMany(ready);
    setWaiting(false);
    if (answer.kind === "signed_out") return;
    if (answer.kind !== "ok") {
      say(answer.kind === "refused" ? answer.message : UNREACHABLE, {
        tone: "failed",
      });
      return;
    }
    const results = answer.value.results;
    const done = new Set(
      results.filter((one) => one.outcome === "scheduled").map((one) => one.id),
    );
    setDrafts((list) => list?.filter((draft) => !done.has(draft.id)) ?? list);
    setTotal((n) => Math.max(0, n - done.size));
    setProblems((before) => {
      const next = new Map(before);
      for (const one of results) {
        if (one.outcome === "refused") next.set(one.id, one.reason);
        else next.delete(one.id);
      }
      return next;
    });
    const made = postsMade(results);
    // Undo only: a second button leaves no room for the words on a phone.
    say(
      resultWords(results),
      made.length > 0
        ? { undo: () => void undo(made), duration: UNDO_MS }
        : { tone: "failed" },
    );
  };

  const undo = async (made: ReturnType<typeof postsMade>) => {
    const answer = await cancelMany(made.map((post) => post.id));
    if (answer.kind === "ok") {
      const { canceled, kept } = postsBack(made, answer.value);
      say(undoneWords(canceled, kept), { tone: "worked" });
      await load();
    } else if (answer.kind !== "signed_out") {
      say(
        answer.kind === "refused"
          ? answer.message
          : "Builtiz couldn't undo this. Your posts are still scheduled. Try again in 1 minute.",
        { tone: "failed" },
      );
    }
  };

  const toggleSkip = (id: string) =>
    setSkipped((before) => {
      const next = new Set(before);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <>
      <Section
        className="w-full max-w-column"
        aria-labelledby="approvals-heading"
      >
        <div id="approvals-heading">
          <SectionHeader title="Drafts from your AI assistants">
            {drafts && drafts.length > 0 ? (
              <span className="text-body text-ink-secondary">
                {total === 1 ? "1 waits" : `${total} wait`}
              </span>
            ) : null}
          </SectionHeader>
        </div>
        {drafts === undefined ? (
          <SectionBody aria-hidden="true">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-4 w-72" />
            <Skeleton className="h-4 w-56" />
          </SectionBody>
        ) : drafts === null ? (
          <SectionBody>
            <CardMessage tone="problem">
              Builtiz couldn't load the drafts that wait for you. Nothing was
              changed.{" "}
              <Button variant="outline" size="sm" onClick={() => void load()}>
                Try again
              </Button>
            </CardMessage>
          </SectionBody>
        ) : drafts.length === 0 ? (
          <EmptyState
            title="Nothing waits for your approval"
            action={
              <Button variant="secondary" asChild>
                <Link href="/settings">Connect an AI assistant</Link>
              </Button>
            }
          >
            <p>
              When an AI assistant writes drafts for you, they appear here. You
              approve them all with one press.
            </p>
          </EmptyState>
        ) : (
          <>
            <p className="px-4 pt-3 text-body text-ink-secondary sm:px-[26px]">
              {zoneSentence(zone)}
            </p>
            <ul
              className="flex flex-col divide-y px-4 sm:px-[26px]"
              aria-label="Drafts that wait for your approval"
            >
              {drafts.map((draft) => (
                <ApprovalRow
                  key={draft.id}
                  draft={draft}
                  accounts={accounts}
                  at={times.get(draft.id) ?? null}
                  zone={zone}
                  now={now}
                  skipped={skipped.has(draft.id)}
                  problem={
                    problems.get(draft.id) ??
                    rowProblem(draft, times.get(draft.id) ?? null, now)
                  }
                  onSkip={() => toggleSkip(draft.id)}
                  onChooseTime={() => {
                    opener.current =
                      document.activeElement instanceof HTMLElement
                        ? document.activeElement
                        : null;
                    setChoosing(draft);
                  }}
                />
              ))}
            </ul>
            {total > drafts.length ? (
              <p className="px-4 pb-2 text-body text-ink-secondary sm:px-[26px]">{`${total - drafts.length} more wait. They show here once you approve these.`}</p>
            ) : null}
            {/* At the foot of the screen on a phone, in reach of a thumb; under the list on a wide window. */}
            <div className="sticky bottom-0 z-10 flex flex-col gap-1.5 rounded-b-2xl border-t bg-card px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-[26px]">
              <Button
                size="lg"
                className="h-11 w-full sm:w-auto sm:self-end"
                aria-disabled={waiting || items.length === 0 || undefined}
                onClick={() => void approve()}
              >
                {waiting ? "Scheduling…" : approveLabel(items.length)}
              </Button>
            </div>
          </>
        )}
      </Section>
      {/* Its code loads when a time is first chosen, not with the page. */}
      {choosing ? (
        <ScheduleSheet
          open
          onOpenChange={(open) => (open ? undefined : setChoosing(null))}
          mode={
            choosing && times.get(choosing.id) ? "change_time" : "choose_time"
          }
          zone={zone}
          {...(choosing && times.get(choosing.id)
            ? { current: times.get(choosing.id)! }
            : {})}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
          onConfirm={async (at) => {
            if (choosing) {
              setTimes((before) => new Map(before).set(choosing.id, at));
              setProblems((before) => {
                const next = new Map(before);
                next.delete(choosing.id);
                return next;
              });
            }
            return null;
          }}
        />
      ) : null}
    </>
  );
}

function ApprovalRow({
  draft,
  accounts,
  at,
  zone,
  now,
  skipped,
  problem,
  onSkip,
  onChooseTime,
}: {
  draft: ApprovalDraft;
  accounts: SocialAccount[] | null;
  at: number | null;
  zone: string;
  now: number;
  skipped: boolean;
  problem: string | null;
  onSkip: () => void;
  onChooseTime: () => void;
}) {
  // In the order the draft chose them.
  const chosen = draft.socialAccountIds.flatMap((id) =>
    (accounts ?? []).filter((account) => account.id === id),
  );
  const heading = draft.title || draft.excerpt || "Untitled draft";
  return (
    <li
      className={`flex flex-col gap-1.5 py-3.5 ${skipped ? "opacity-60" : ""}`}
    >
      <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
        From {draft.writtenBy}
      </p>
      <p className="text-body font-semibold [overflow-wrap:anywhere]">
        {heading}
      </p>
      {draft.title && draft.excerpt ? (
        <p className="line-clamp-3 text-body text-ink-secondary [overflow-wrap:anywhere]">
          {draft.excerpt}
        </p>
      ) : null}
      {draft.socialAccountIds.length > 0 ? (
        accounts === null ? (
          <p className="text-body text-ink-secondary">
            Builtiz couldn't load its social accounts.
          </p>
        ) : (
          <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink-secondary">
            {chosen.map((account) => (
              <span
                key={account.id}
                className="inline-flex min-w-0 items-center gap-1.5"
              >
                <NetworkIcon
                  network={account.network}
                  className="size-3.5 shrink-0"
                />
                <span className="truncate">{shownName(account)}</span>
                {account.state !== "connected" ? (
                  <span>(needs reconnecting)</span>
                ) : null}
              </span>
            ))}
          </p>
        )
      ) : null}
      <p className="text-body">
        {at !== null ? rowWords(at, zone, now) : "No time yet"}
      </p>
      {problem && !skipped ? (
        <p className="text-body text-not-posted-foreground">{problem}</p>
      ) : null}
      {skipped ? (
        <p className="text-body text-ink-secondary">
          Skipped. It stays here for later.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          variant="secondary"
          className="pointer-coarse:h-11"
          onClick={onChooseTime}
          aria-label={`${at !== null ? "Change time" : "Choose time"}: ${heading}`}
        >
          {at !== null ? "Change time" : "Choose time"}
        </Button>
        <Button variant="secondary" className="pointer-coarse:h-11" asChild>
          <Link href={`/drafts/${draft.id}`} aria-label={`Edit: ${heading}`}>
            Edit
          </Link>
        </Button>
        <Button
          variant="ghost"
          className="pointer-coarse:h-11"
          aria-pressed={skipped}
          onClick={onSkip}
          aria-label={`${skipped ? "Include" : "Skip"}: ${heading}`}
        >
          {skipped ? "Include" : "Skip"}
        </Button>
      </div>
    </li>
  );
}
