'use client';

import { assistantPostEmailsOf, type Assistant, type SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CircleAlert, Copy, Ellipsis } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AccountPicture } from '@/components/account-picture';
import { AssistantChoices, type Choice } from '@/components/assistant-choices';
import { AssistantMark } from '@/components/assistant-mark';
import { commandWords, wordsWithCode } from '@/components/command-words';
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
  ASSISTANTS_ACCESS_INTRO,
  changeAssistant,
  changeLine,
  choicesFor,
  connectedLine,
  disconnectAssistant,
  disconnectWords,
  EMAIL_SWITCH_HINT,
  EMAIL_SWITCH_LABEL,
  emailsSavedLine,
  listAssistants,
  MAY_POST_TO,
  mayPostToName,
  onThisComputer,
  postsTodayLine,
  rowWords,
  savedLine,
  saveEmailsBeforePosts,
  serverAddress,
} from '@/lib/assistants';
import { readOnReturn } from '@/lib/read-on-return';
import { fetchMe } from '@/lib/sign-in-api';
import { useTimeZone } from '@/lib/time-zone';
import { theSession } from '@/lib/session-store';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { downloadLabel, stepWith, type PickerChoice } from '@/lib/assistant-step';
import { shownName } from '@/lib/shown-name';
import { accountMayPost, assistantAccountTarget, canChooseAssistantPostingAccount, changeAccountPosting, settingsPostingChange } from '@/lib/assistant-account-access';
import { say } from '@/lib/toasts';
import { CardMessage } from './sign-in/pieces';

const ASSISTANT_DISCONNECTED = "Builtiz couldn't find this AI assistant. It may already be disconnected.";
const UNREACHABLE = "Builtiz couldn't do this right now. Nothing was changed. Try again in 1 minute.";

/**
 * Settings > AI assistants (Register 9 Dec, 17): the promise once, then each connected assistant with its mark, name
 * and address, what it may do and where, and when it was last used, with Change, and Disconnect in its "…" menu. With
 * none, the address to paste into an assistant.
 */
export function SettingsAssistants({ choices }: { choices: PickerChoice[] }) {
  const target = permissionTarget(useSearchParams());
  const [assistants, setAssistants] = useState<Assistant[] | null | undefined>(undefined);
  const [socialAccounts, setSocialAccounts] = useState<SocialAccount[] | null>(null);
  // Email notices before an assistant posts, the account's setting; null when it couldn't be read (no switch then).
  const [emails, setEmails] = useState<boolean | null>(null);
  const [changing, setChanging] = useState<Assistant | null>(null);
  const [changeWarning, setChangeWarning] = useState<string | null>(null);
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
    return list.kind === 'ok' ? list.value : null;
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);
  // A new assistant is listed once its app collects its sign-in, often while the person is in that app's tab or window:
  // coming back to this one reads the list again (`lib/read-on-return.ts`), so the row is there without a reload. A
  // Disconnect or Save made while the read was on its way wins: the read would bring back what it replaced.
  const changes = useRef(0);
  useEffect(
    () =>
      readOnReturn({ document, window }, async () => {
        const before = changes.current;
        const list = await listAssistants();
        if (list.kind === 'ok' && changes.current === before) setAssistants(list.value);
      }),
    [],
  );

  const disconnect = async (assistant: Assistant) => {
    const answer = await disconnectAssistant(assistant.id);
    // Not found: already disconnected, from another tab or device. Either way it is gone.
    if (answer.kind === 'ok' || (answer.kind === 'refused' && answer.status === 404)) {
      changes.current += 1;
      setAssistants((list) => list?.filter((other) => other.id !== assistant.id) ?? list);
      say(`${assistant.name} is disconnected. It can no longer use Builtiz.`, { tone: 'worked' });
      heading.current?.focus();
      return;
    }
    if (answer.kind !== 'signed_out') say(answer.kind === 'refused' ? answer.message : UNREACHABLE, { tone: 'failed' });
  };

  const linkedAccount = target
    ? socialAccounts?.find(account => account.id === target.accountId && account.state !== 'disconnected')
    : undefined;
  const linkedAssistant = target && linkedAccount ? assistants?.find(assistant => assistant.id === target.assistantId) : undefined;
  const editing = changing ?? linkedAssistant;
  const targetedAccount = changing ? undefined : linkedAccount;
  const closeChange = () => {
    setChanging(null);
    if (targetedAccount && target) {
      const url = new URL(window.location.href);
      const current = permissionTarget(url.searchParams);
      if (url.pathname === '/settings' && current?.assistantId === target.assistantId && current.accountId === target.accountId) {
        url.searchParams.delete('assistant');
        url.searchParams.delete('account');
        // Update the target without remounting Settings and losing the warning or keyboard focus.
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      }
      window.setTimeout(() => heading.current?.focus(), 50);
    } else {
      backToOpener();
    }
  };

  return (
    <Section className="w-full max-w-column" aria-labelledby="ai-assistants">
      <div ref={heading} tabIndex={-1} id="ai-assistants" className="focus:outline-hidden">
        <SectionHeader title="AI assistants" />
      </div>
      <SectionBody>
        {changeWarning ? <CardMessage tone="problem">{changeWarning}</CardMessage> : null}
        {target !== undefined && Array.isArray(assistants) && !linkedAssistant ? (
          socialAccounts === null && target && assistants.some(assistant => assistant.id === target.assistantId) ? (
            <CardMessage tone="problem">
              Builtiz couldn't load the social account for this link.{' '}
              <Button variant="outline" size="sm" onClick={() => void load()}>Try again</Button>
            </CardMessage>
          ) : (
            <CardMessage tone="problem">This permission link is unavailable. Check the signed-in account or choose an assistant below.</CardMessage>
          )
        ) : null}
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
            {assistants.length > 0 ? <p className="text-body text-ink-secondary">{ASSISTANTS_ACCESS_INTRO}</p> : null}
            {assistants.length > 0 ? (
              <ul className="flex flex-col divide-y" aria-label="Your AI assistants">
                {assistants.map((assistant) => (
                  <AssistantRow
                    key={assistant.id}
                    assistant={assistant}
                    socialAccounts={socialAccounts}
                    onChange={() => open(() => {
                      setChangeWarning(null);
                      setChanging(assistant);
                    })}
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
      {editing ? (
        <ChangeDialog
          key={targetedAccount ? `${editing.id}/${targetedAccount.id}` : editing.id}
          assistant={editing}
          account={targetedAccount}
          socialAccounts={socialAccounts}
          onClose={closeChange}
          reload={load}
          onIdentityChanged={(warning) => {
            setChangeWarning(warning);
            closeChange();
          }}
          onSaved={(saved) => {
            changes.current += 1;
            setAssistants((list) => list?.map((other) => (other.id === saved.id ? saved : other)) ?? list);
            closeChange();
            const message = targetedAccount
              ? accountMayPost(saved, targetedAccount.id)
                ? `Posting access saved for ${shownName(targetedAccount)}.`
                : `Posting access removed for ${shownName(targetedAccount)}.`
              : savedLine(editing, saved);
            say(message, { tone: 'worked' });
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
                  {disconnectWords(asking.name, asking.address)}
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
          <p className="text-body text-ink-secondary">{more.length > 0 ? <>1. {wordsWithCode(step.words)}</> : wordsWithCode(step.words)}</p>
          {/* A file the step asks for, saved before the assistant's form is open (ChatGPT's icon); the same file as the page's. */}
          {step.download ? (
            <a
              href={step.download}
              download
              className="self-start rounded-sm text-body font-medium text-link underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
            >
              {downloadLabel(step.download)}
            </a>
          ) : null}
          {step.copy ? <CopyLine text={step.copy} what={step.copy === address ? 'the address' : 'this step'} onCopy={() => void copy(step.copy!, step.copy === address ? 'address' : 'step')} /> : null}
          {more.length > 0 ? (
            <details className="group">
              <summary className="cursor-pointer text-body font-semibold">More steps</summary>
              <ol className="mt-2 flex flex-col gap-2">
                {more.map((one, index) => (
                  <li key={one.words} className="flex flex-col gap-1">
                    <p className="text-body text-ink-secondary">{`${index + 2}. `}{wordsWithCode(one.words)}</p>
                    {one.copy ? <code className="rounded-md bg-secondary px-2.5 py-2 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{commandWords(one.copy)}</code> : null}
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
      <code className="min-w-0 flex-1 rounded-md bg-secondary px-2.5 py-2 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">{commandWords(text)}</code>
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
  const accountsToReconnect = row.reach?.kind === 'accounts'
    ? row.reach.accounts.filter(account => account.state === 'needs_reconnecting')
    : [];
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
        <span className="hidden text-xs text-muted-foreground sm:inline">{row.time}</span>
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
      <p className={`col-[2/-1] text-xs text-muted-foreground [overflow-wrap:anywhere] sm:hidden ${onThisComputer(assistant.address) ? 'first-letter:uppercase' : ''}`}>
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
      {accountsToReconnect.length > 0 ? (
        <ul className="col-[2/-1] flex flex-col gap-1 text-body">
          {accountsToReconnect.map(account => (
            <li key={account.id} className="[overflow-wrap:anywhere]">
              <Link href={`/social-accounts?access=${account.id}`} className="font-semibold text-link underline">
                Reconnect {shownName(account)} on {RULES[account.network].name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * "May post to", then the pictures of those social accounts side by side (never overlapping: each picture's corner
 * badge says its network); each one's name on hover and all of them for screen readers, with "(needs reconnecting)"
 * after one that does (`mayPostToName`), and in Change.
 */
function MayPostTo({ accounts }: { accounts: SocialAccount[] }) {
  const words = accounts.map(mayPostToName);
  const shown = accounts.slice(0, PICTURES_SHOWN);
  const more = accounts.length - shown.length;
  return (
    <p className="col-[2/-1] flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink-secondary">
      {MAY_POST_TO}
      <span className="sr-only">{` ${words.join('; ')}.`}</span>
      <span aria-hidden="true" title={words.join('\n')} className="flex items-center">
        <span className="flex gap-1.5">
          {shown.map((account) => (
            <AccountPicture key={account.id} network={account.network} avatarUrl={account.avatarUrl} size="avatar" />
          ))}
        </span>
        {more > 0 ? <span className="ml-1.5 text-xs font-semibold tabular-nums">{`+${more}`}</span> : null}
      </span>
    </p>
  );
}

function ChangeDialog({ assistant, account, socialAccounts, onClose, reload, onIdentityChanged, onSaved }: {
  assistant: Assistant;
  account?: SocialAccount;
  socialAccounts: SocialAccount[] | null;
  onClose: () => void;
  reload: () => Promise<Assistant[] | null>;
  onIdentityChanged: (warning: string) => void;
  onSaved: (saved: Assistant) => void;
}) {
  const { shown: zone } = useTimeZone();
  const [choice, setChoice] = useState<Choice>(() => settingsChoice(assistant));
  const [original, setOriginal] = useState(assistant);
  const [posting, setPosting] = useState(() => !!account && accountMayPost(assistant, account.id));
  const postingChanged = account ? posting !== accountMayPost(original, account.id) : true;
  const cannotGrant = account?.network === 'tiktok';
  const change = account ? changeAccountPosting(original, account.id, posting) : settingsPostingChange(choice, socialAccounts);
  const [requiresReload, setRequiresReload] = useState(false);
  const saveDisabled = requiresReload || !change || !postingChanged || Boolean(cannotGrant && posting);
  const accountCheckbox = useRef<HTMLInputElement>(null);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    if (waiting || saveDisabled || !change) return;
    setWaiting(true);
    setProblem(null);
    const { canPost, socialAccountIds, address, name } = original;
    const expectedAccess = { canPost, socialAccountIds, address, name };
    const answer = await changeAssistant(assistant.id, { ...change, expectedAccess });
    if (answer.kind === 'refused' && answer.status === 409) {
      const latest = (await reload())?.find(item => item.id === assistant.id);
      if (!latest) {
        onIdentityChanged("Builtiz couldn't confirm this assistant is still connected. Reopen its settings to review access.");
        return;
      }
      if (latest.address !== original.address || latest.name !== original.name) {
        onIdentityChanged('This assistant’s identity changed. Reopen its settings and check its name and address before changing access.');
        return;
      }
      setOriginal(latest);
      setChoice(settingsChoice(latest));
      setPosting(!!account && accountMayPost(latest, account.id));
      setProblem('Assistant access changed. Review the current permissions before saving.');
      setWaiting(false);
      return;
    }
    if (answer.kind === 'ok') {
      if (answer.value.address !== original.address || answer.value.name !== original.name) {
        await reload();
        onIdentityChanged('This assistant’s identity changed. Reopen its settings and check its name and address before changing access.');
        return;
      }
      setWaiting(false);
      if (account && accountMayPost(answer.value, account.id) !== posting) {
        setProblem("Builtiz couldn't confirm that permission change. Reload this page to check the current permissions.");
        return;
      }
      onSaved(answer.value);
    } else {
      setWaiting(false);
      if (answer.kind === 'refused' && answer.status === 404 && answer.message !== ASSISTANT_DISCONNECTED) {
        setRequiresReload(true);
        setProblem("Builtiz couldn't confirm the permission change. Reload to check access and try again if needed.");
      } else if (answer.kind !== 'signed_out') {
        setProblem(answer.kind === 'refused' ? answer.message : UNREACHABLE);
      }
    }
  };
  return (
    <Dialog open onOpenChange={(open) => (open || waiting ? undefined : onClose())}>
      {/* Taller than the window with many social accounts: it scrolls inside, so its buttons stay reachable. */}
      <DialogContent
        closeDisabled={waiting}
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] overflow-y-auto"
        onOpenAutoFocus={(event) => {
          const checkbox = accountCheckbox.current;
          if (!checkbox || checkbox.disabled) return;
          event.preventDefault();
          checkbox.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle className="[overflow-wrap:anywhere]">
            {account ? `Manage posting access for ${original.name}` : `Change what ${original.name} may do`}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {account ? `${RULES[account.network].name} · ${shownName(account)}` : changeLine(original)}
          </DialogDescription>
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{original.address}</p>
          {/* Moved here from the row, which says only when it was last used. */}
          <p className="text-xs text-muted-foreground">{connectedLine(original.connectedAt, Date.now(), zone)}</p>
        </DialogHeader>
        <form
          className="flex min-w-0 flex-col gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          {account ? (
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-border p-3 text-body font-semibold">
              <input
                ref={accountCheckbox}
                type="checkbox"
                className="size-4 shrink-0 accent-foreground"
                checked={posting}
                disabled={waiting || (cannotGrant && !posting)}
                onChange={event => setPosting(event.target.checked)}
              />
              <span className="[overflow-wrap:anywhere]">Allow {original.name} to post to {shownName(account)}</span>
            </label>
          ) : (
            <AssistantChoices name={original.name} value={choice} onChange={setChoice} socialAccounts={socialAccounts} place="settings" disabled={waiting} choices={choicesFor(original)} />
          )}
          {!account && choice.canPost && !change && socialAccounts?.some(canChooseAssistantPostingAccount) ? (
            <p className="text-body text-muted-foreground">Choose at least 1 social account to allow posting.</p>
          ) : null}
          {cannotGrant ? <p className="text-body text-muted-foreground">Schedule TikTok posts in Builtiz.</p> : null}
          {account && posting && !cannotGrant ? <p className="text-body text-muted-foreground">{choicesFor(original)[0].hint}</p> : null}
          {account && posting && !cannotGrant && !original.canPost ? <p className="text-body text-muted-foreground">{changeLine(original)}</p> : null}
          {account ? (
            <Link href={`/social-accounts?access=${account.id}`} className="text-body font-semibold text-link underline [overflow-wrap:anywhere]">
              {account.state === 'needs_reconnecting' ? `Reconnect ${shownName(account)} on ${RULES[account.network].name}` : 'View account permissions'}
            </Link>
          ) : null}
          <p className="text-body text-muted-foreground">
            Removing posting access still lets the assistant read and edit drafts. Already scheduled posts stay on the calendar.
            {' '}<Link className="font-semibold text-link underline" href="/calendar">View Calendar</Link>
          </p>
          {problem ? (
            <CardMessage tone="problem">
              {problem}{' '}
              {requiresReload ? <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>Reload page</Button> : null}
            </CardMessage>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="secondary" disabled={waiting} onClick={onClose}>
              Keep as it is
            </Button>
            <Button type="submit" disabled={saveDisabled} aria-disabled={waiting || undefined}>
              {waiting ? 'Saving…' : 'Save changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function settingsChoice(assistant: Assistant): Choice {
  return { canPost: assistant.canPost, socialAccountIds: assistant.canPost ? assistant.socialAccountIds : [] };
}

function permissionTarget(params: Pick<URLSearchParams, 'getAll'>) {
  const singleValue = (key: string) => {
    const values = params.getAll(key);
    return values.length > 1 ? values : values[0];
  };
  return assistantAccountTarget(singleValue('assistant'), singleValue('account'));
}
