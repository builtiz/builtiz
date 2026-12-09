'use client';

import { assistantPostEmailsOf, type Assistant, type SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import { CircleAlert, Copy, Ellipsis } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AccountPicture } from '@/components/account-picture';
import { AssistantChoices, type Choice } from '@/components/assistant-choices';
import { AssistantMark } from '@/components/assistant-mark';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { SettingSwitch } from '@/components/setting-switch';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { NativeSelect } from '@/components/ui/native-select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ASSISTANTS_PROMISE,
  changeAssistant,
  changeLine,
  connectedLine,
  disconnectAssistant,
  disconnectWords,
  EMAIL_SWITCH_HINT,
  EMAIL_SWITCH_LABEL,
  emailsSavedLine,
  listAssistants,
  MAY_POST_TO,
  onThisComputer,
  postsTodayLine,
  rowWords,
  savedLine,
  saveEmailsBeforePosts,
  serverAddress,
  waitingUntil,
} from '@/lib/assistants';
import { fetchMe } from '@/lib/sign-in-api';
import { useTimeZone } from '@/lib/time-zone';
import { theSession } from '@/lib/session-store';
import { shownName } from '@/lib/shown-name';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { stepWith, type PickerChoice } from '@/lib/assistant-step';
import { say } from '@/lib/toasts';
import { CardMessage } from './sign-in/pieces';

const UNREACHABLE = "Builtiz couldn't do this right now. Nothing was changed. Try again in 1 minute.";
/** How often a row waiting for its app is read again. */
const WAITING_READ_MS = 5_000;

/**
 * Settings > AI assistants (Register 9 Dec, 17): the promise once, then each connected assistant with its mark, name
 * and address, what it may do and where, and when it was last used, with Change, and Disconnect in its "…" menu. With
 * none, the address to paste into an assistant.
 */
export function SettingsAssistants({ choices }: { choices: PickerChoice[] }) {
  const [assistants, setAssistants] = useState<Assistant[] | null | undefined>(undefined);
  const [socialAccounts, setSocialAccounts] = useState<SocialAccount[] | null>(null);
  // Email notices before an assistant posts, the account's setting; null when it couldn't be read (no switch then).
  const [emails, setEmails] = useState<boolean | null>(null);
  const [changing, setChanging] = useState<Assistant | null>(null);
  const [asking, setAsking] = useState<Assistant | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  // The button that opened a dialog, so the keyboard goes back to it when the dialog closes.
  const opener = useRef<HTMLElement | null>(null);
  // After the dialog's own focus handling, which runs as it unmounts and would leave the keyboard on the page.
  const backToOpener = () => window.setTimeout(() => opener.current?.isConnected && opener.current.focus(), 50);
  const open = (then: () => void) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    then();
  };

  const load = useCallback(async () => {
    const [list, accounts, me] = await Promise.all([
      listAssistants(),
      listSocialAccounts().then((answer) => answer.accounts).catch(() => null),
      fetchMe().catch(() => null),
    ]);
    setAssistants(list.kind === 'ok' ? list.value : null);
    setSocialAccounts(accounts);
    setEmails(assistantPostEmailsOf(me));
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);
  // A row waiting for its app is read again every few seconds while the tab shows, so it turns into "Connected", or
  // goes, without a reload: never past the app's time (`waitingUntil`), and not once signed out (signing in again
  // reloads the list). A failed read keeps the list and tries again. Any change to the list (a read, Disconnect, Save)
  // starts the wait again and drops a read still on its way, which would bring back what the change replaced.
  useEffect(() => {
    const until = waitingUntil(assistants);
    if (until === null) return;
    let replaced = false;
    let timer: number | undefined;
    const read = async () => {
      if (document.visibilityState !== 'visible') return later();
      const list = await listAssistants();
      if (replaced) return;
      if (list.kind === 'ok') setAssistants(list.value);
      else if (list.kind !== 'signed_out') later();
    };
    const later = () => {
      if (Date.now() < until) timer = window.setTimeout(() => void read(), WAITING_READ_MS);
    };
    later();
    return () => {
      replaced = true;
      window.clearTimeout(timer);
    };
  }, [assistants]);

  const disconnect = async (assistant: Assistant) => {
    const answer = await disconnectAssistant(assistant.id);
    // Not found: already disconnected, from another tab or device. Either way it is gone.
    if (answer.kind === 'ok' || (answer.kind === 'refused' && answer.status === 404)) {
      setAssistants((list) => list?.filter((other) => other.id !== assistant.id) ?? list);
      say(`${assistant.name} is disconnected. It can no longer use Builtiz.`, { tone: 'worked' });
      heading.current?.focus();
      return;
    }
    if (answer.kind !== 'signed_out') say(answer.kind === 'refused' ? answer.message : UNREACHABLE, { tone: 'failed' });
  };

  return (
    <Section className="w-full max-w-column" aria-labelledby="ai-assistants">
      <div ref={heading} tabIndex={-1} id="ai-assistants" className="outline-none">
        <SectionHeader title="AI assistants" />
      </div>
      <SectionBody>
        {assistants === undefined ? (
          <div aria-hidden="true" className="flex flex-col gap-2">
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-4 w-64" />
          </div>
        ) : assistants === null ? (
          <CardMessage tone="problem">
            Builtiz couldn't load your AI assistants. Nothing was changed.{' '}
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          </CardMessage>
        ) : (
          <>
            {assistants.length > 0 ? <p className="text-body text-ink-secondary">{ASSISTANTS_PROMISE}</p> : null}
            {assistants.length > 0 ? (
              <ul className="flex flex-col divide-y" aria-label="Your AI assistants">
                {assistants.map((assistant) => (
                  <AssistantRow
                    key={assistant.id}
                    assistant={assistant}
                    socialAccounts={socialAccounts}
                    onChange={() => open(() => setChanging(assistant))}
                    onDisconnect={(from) => {
                      // Back to the row's "…" button afterwards: the menu item that was pressed is gone.
                      opener.current = from;
                      setAsking(assistant);
                    }}
                  />
                ))}
              </ul>
            ) : null}
            {/* Shared by every assistant of the account, so said once, under them all, each apart from the last row. */}
            {postsTodayLine(assistants) ? <p className="border-t pt-3 text-body text-ink-secondary">{postsTodayLine(assistants)}</p> : null}
            {postsTodayLine(assistants) && emails !== null ? (
              <div className="border-t pt-3.5">
                <EmailsSwitch on={emails} onSaved={setEmails} />
              </div>
            ) : null}
            <ConnectLine first={assistants.length === 0} choices={choices} />
          </>
        )}
      </SectionBody>
      {changing ? (
        <ChangeDialog
          assistant={changing}
          socialAccounts={socialAccounts}
          onClose={() => {
            setChanging(null);
            backToOpener();
          }}
          onSaved={(saved) => {
            setAssistants((list) => list?.map((other) => (other.id === saved.id ? saved : other)) ?? list);
            setChanging(null);
            backToOpener();
            say(savedLine(changing, saved), { tone: 'worked' });
          }}
        />
      ) : null}
      <AlertDialog open={asking !== null} onOpenChange={(isOpen) => (isOpen ? undefined : setAsking(null))}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // After Keep connected or Escape, back to the row's "…"; after Disconnect the row is gone and the
            // keyboard goes to the section's heading (`disconnect`).
            event.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
        >
          {asking ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle className="[overflow-wrap:anywhere]">Disconnect {asking.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  {disconnectWords(asking.name)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel className="pointer-coarse:h-11">Keep connected</AlertDialogCancel>
                <AlertDialogAction variant="destructive" className="pointer-coarse:h-11" onClick={() => void disconnect(asking)}>
                  Disconnect
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </Section>
  );
}

/**
 * "Email me before an AI assistant posts": the account's setting, shared by every assistant. Saved at once; a save
 * that fails puts the switch back and says nothing was changed.
 */
function EmailsSwitch({ on, onSaved }: { on: boolean; onSaved: (on: boolean) => void }) {
  return (
    <SettingSwitch
      id="emails-switch"
      label={EMAIL_SWITCH_LABEL}
      hint={EMAIL_SWITCH_HINT}
      on={on}
      save={saveEmailsBeforePosts}
      onOf={(value) => value.assistantPostEmails}
      savedLine={emailsSavedLine}
      onSaved={onSaved}
    />
  );
}

/**
 * The address to paste, or, once the person picks a shown assistant, that assistant's one step with Copy and the rest
 * under "More steps" (Register 7 Dec 6). `choices` comes from the server (app/(app)/settings/page.tsx): only the
 * assistants tested within 90 days, by the server's clock in UTC.
 */
function ConnectLine({ first, choices }: { first: boolean; choices: PickerChoice[] }) {
  const [address, setAddress] = useState('');
  const [chosen, setChosen] = useState('');
  const selectId = useId();
  useEffect(() => {
    setAddress(serverAddress(window.location.origin));
  }, []);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      say(`Copied the ${what}.`, { tone: 'worked' });
    } catch {
      say(`Builtiz couldn't copy the ${what}. Select it and copy it.`, { tone: 'news' });
    }
  };
  const choice = choices.find((one) => one.id === chosen) ?? null;
  const step = choice ? stepWith(choice.step, address) : null;
  const more = choice ? choice.more.map((one) => stepWith(one, address)) : [];
  return (
    <div className={first ? 'flex flex-col gap-2.5' : 'flex flex-col gap-2.5 border-t pt-3'}>
      {choices.length > 0 ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={selectId} className="text-body font-semibold">
            Which assistant do you use?
          </label>
          <NativeSelect id={selectId} value={chosen} onChange={(event) => setChosen(event.target.value)} className="max-w-xs">
            <option value="">Choose one</option>
            {choices.map((one) => (
              <option key={one.id} value={one.id}>
                {one.name}
              </option>
            ))}
            {/* Like "Choose one": the address to paste, which works in any assistant that takes it. */}
            <option value="another">Another assistant</option>
          </NativeSelect>
        </div>
      ) : null}
      {/* One short line is read out when the choice changes, never the steps themselves. */}
      <p role="status" className="sr-only">
        {choice ? `Steps for ${choice.name} below.` : ''}
      </p>
      {choice && step ? (
        <div className="flex flex-col gap-2.5">
          {/* Numbered like the steps under "More steps", which go on from 2. */}
          <p className="text-body text-ink-secondary">{more.length > 0 ? `1. ${step.words}` : step.words}</p>
          {step.copy ? <CopyLine text={step.copy} what={step.copy === address ? 'the address' : 'this step'} onCopy={() => void copy(step.copy!, step.copy === address ? 'address' : 'step')} /> : null}
          {more.length > 0 ? (
            <details className="group">
              <summary className="cursor-pointer text-body font-semibold">More steps</summary>
              <ol className="mt-2 flex flex-col gap-2">
                {more.map((one, index) => (
                  <li key={one.words} className="flex flex-col gap-1">
                    <p className="text-body text-ink-secondary">{`${index + 2}. ${one.words}`}</p>
                    {one.copy ? <code className="rounded-md bg-secondary px-2.5 py-2 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{one.copy}</code> : null}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : (
        <>
          <p className="text-body text-ink-secondary">
            {first
              ? 'No AI assistant is connected yet. To connect one, paste this address into your AI assistant. Your assistant then opens Builtiz, and you choose what it may do.'
              : 'To connect another AI assistant, paste this address into it.'}
          </p>
          <CopyLine text={address} what="the address" onCopy={() => void copy(address, 'address')} />
        </>
      )}
    </div>
  );
}

/** One line of text to copy: an address, a command, or a few lines of settings. */
function CopyLine({ text, what, onCopy }: { text: string; what: string; onCopy: () => void }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <code className="min-w-0 flex-1 rounded-md bg-secondary px-2.5 py-2 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</code>
      <Button variant="secondary" onClick={onCopy}>
        <Copy className="size-4" aria-hidden="true" />
        Copy<span className="sr-only">{` ${what}`}</span>
      </Button>
    </div>
  );
}

/** How many social accounts a row shows as pictures; more show as "+N", and every one is said on hover and to screen readers. */
const PICTURES_SHOWN = 6;

/**
 * One assistant (lib/assistants.ts `rowWords`): its mark, name and address, then what it may do and where, and a line
 * with an amber sign for each thing the person must do before it can post. When it was last used sits beside the
 * buttons on a wide screen, under the name on a phone, where the buttons stay beside the name. The address is always
 * shown in words: it is how a look-alike name shows. Disconnect is in the "…" menu, as on Social accounts.
 */
function AssistantRow({ assistant, socialAccounts, onChange, onDisconnect }: { assistant: Assistant; socialAccounts: SocialAccount[] | null; onChange: () => void; onDisconnect: (from: HTMLElement | null) => void }) {
  const { shown: zone } = useTimeZone();
  const menu = useRef<HTMLButtonElement>(null);
  const row = rowWords(assistant, socialAccounts, Date.now(), zone);
  // Waiting for its app says more than a time: it gets its own line at every width.
  const timeBeside = row.mark !== 'waiting';
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 first:pt-0 last:pb-0">
      <span className="row-span-2 self-start">
        <AssistantMark mark={row.mark} />
      </span>
      <p className="text-body [overflow-wrap:anywhere]">
        <span className="font-semibold">{assistant.name}</span>
        <span className="hidden text-muted-foreground sm:inline"> · {assistant.address}</span>
      </p>
      <div className="flex shrink-0 items-center gap-3">
        {timeBeside ? <span className="hidden text-xs text-muted-foreground sm:inline">{row.time}</span> : null}
        <span className="flex items-center gap-1">
          <Button variant="secondary" size="sm" className="pointer-coarse:h-11" onClick={onChange} aria-label={`Change what ${assistant.name} may do`}>
            Change
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button ref={menu} variant="ghost" size="icon" aria-label={`More for ${assistant.name}`} className="pointer-coarse:size-11">
                <Ellipsis aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => onDisconnect(menu.current)}>Disconnect</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
      {/* On a phone the address moves under the name, with the time. */}
      {/* A capital only for "an app on this computer": a web address is shown exactly as it is. The time starts with one. */}
      <p className={`col-[2/-1] text-xs text-muted-foreground [overflow-wrap:anywhere] ${timeBeside ? 'sm:hidden' : ''} ${onThisComputer(assistant.address) ? 'first-letter:uppercase' : ''}`}>
        <span className="sm:hidden">{`${assistant.address} · `}</span>
        {row.time}
      </p>
      {row.reach?.kind === 'drafts' ? <p className="col-[2/-1] text-body text-ink-secondary">Drafts only</p> : null}
      {row.reach?.kind === 'line' ? <p className="col-[2/-1] text-body text-ink-secondary">{row.reach.words}</p> : null}
      {row.reach?.kind === 'accounts' ? <MayPostTo accounts={row.reach.accounts} /> : null}
      {row.problems.map((problem) => (
        <p key={problem} className="col-[2/-1] flex items-start gap-1.5 text-body text-ink-secondary">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-needs-you-foreground" aria-hidden="true" />
          {problem}
        </p>
      ))}
      {row.note ? <p className="col-[2/-1] text-body text-ink-secondary">{row.note}</p> : null}
    </li>
  );
}

/** "May post to", then the pictures of those social accounts, overlapping a little; each one's name on hover, all of them for screen readers. */
function MayPostTo({ accounts }: { accounts: SocialAccount[] }) {
  const words = accounts.map((account) => `${RULES[account.network].name}, ${shownName(account)}`);
  const shown = accounts.slice(0, PICTURES_SHOWN);
  const more = accounts.length - shown.length;
  return (
    <p className="col-[2/-1] flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-secondary">
      {MAY_POST_TO}
      <span className="sr-only">{` ${words.join('; ')}.`}</span>
      <span aria-hidden="true" title={words.join('\n')} className="flex items-center">
        <span className="flex -space-x-1">
          {shown.map((account) => (
            <span key={account.id} className="rounded-full ring-2 ring-card">
              <AccountPicture network={account.network} avatarUrl={account.avatarUrl} size="avatar" />
            </span>
          ))}
        </span>
        {more > 0 ? <span className="ml-1.5 text-xs font-semibold tabular-nums">{`+${more}`}</span> : null}
      </span>
    </p>
  );
}

function ChangeDialog({ assistant, socialAccounts, onClose, onSaved }: { assistant: Assistant; socialAccounts: SocialAccount[] | null; onClose: () => void; onSaved: (saved: Assistant) => void }) {
  const { shown: zone } = useTimeZone();
  const [choice, setChoice] = useState<Choice>({ canPost: assistant.canPost, socialAccountIds: assistant.socialAccountIds });
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    if (waiting) return;
    setWaiting(true);
    setProblem(null);
    // Social accounts that could not be read are left as they are: only what the person saw is sent.
    const change =
      socialAccounts === null
        ? { canPost: choice.canPost }
        : {
            canPost: choice.canPost,
            // A social account disconnected since has no box to untick: it is left out, never sent to be refused.
            socialAccountIds: choice.socialAccountIds.filter((id) => socialAccounts.some((account) => account.id === id && account.state !== 'disconnected')),
          };
    const answer = await changeAssistant(assistant.id, change);
    setWaiting(false);
    if (answer.kind === 'ok') onSaved(answer.value);
    else if (answer.kind !== 'signed_out') setProblem(answer.kind === 'refused' ? answer.message : UNREACHABLE);
  };
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      {/* Taller than the window with many social accounts: it scrolls inside, so its buttons stay reachable. */}
      <DialogContent closeDisabled={waiting} className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">Change what {assistant.name} may do</DialogTitle>
          <DialogDescription>{changeLine(assistant)}</DialogDescription>
          {/* Moved here from the row, which says only when it was last used. */}
          {assistant.signInFinished !== false ? <p className="text-xs text-muted-foreground">{connectedLine(assistant.connectedAt, Date.now(), zone)}</p> : null}
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <AssistantChoices name={assistant.name} value={choice} onChange={setChoice} socialAccounts={socialAccounts} place="settings" disabled={waiting} />
          {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Keep as it is
            </Button>
            <Button type="submit" aria-disabled={waiting || undefined}>
              {waiting ? 'Saving…' : 'Save changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
