'use client';

import { NewAssistant } from '@/components/new-assistant';
import { assistantPostEmailsOf, type Assistant, type SocialAccount } from '@builtiz/contracts';
import { RULES } from '@builtiz/connectors/rules';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronDown, CircleAlert, Copy, Ellipsis, Search, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AccountPicture } from '@/components/account-picture';
import { AssistantChoices, type Choice } from '@/components/assistant-choices';
import { AssistantDraftRequest } from '@/components/assistant-draft-request';
import { AssistantLogo } from '@/components/assistant-logo';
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
import { AssistantConfig } from '@/components/assistant-config';
import { AssistantLaunch } from '@/components/assistant-launch';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  ASSISTANTS_PROMISE,
  CHOICES,
  SHARED_ASSISTANT_ACCESS,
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
  X_ASSISTANT_ACCESS,
  xAssistantAccountLabel,
} from '@/lib/assistants';
import { readOnReturn } from '@/lib/read-on-return';
import { socialAccountAccessHref } from '@/lib/social-account-access';
import { reconnectAddress } from '@/lib/connect-form';
import { saveAssistantAccess, settingsAccessChange } from '@/lib/settings-assistant-access';
import { fetchMe } from '@/lib/sign-in-api';
import { useTimeZone } from '@/lib/time-zone';
import { theSession } from '@/lib/session-store';
import { listSocialAccounts } from '@/lib/social-accounts-api';
import { downloadLabel, isMcpAddress, MCP_ALLOW, MCP_CHECK, MCP_REQUIREMENTS, MCP_REDISCOVER, MCP_RESULT, MCP_SAVED_ACCESS, remoteSettings, setupAction, stepWith, type PickerChoice } from '@/lib/assistant-step';
import { assistantOrder, byAssistantName, matchesAssistant } from '@/lib/assistant-search';
import { shownName } from '@/lib/shown-name';
import { accountMayPost, assistantAccountTarget, canChooseAssistantPostingAccount, changeAccountPosting } from '@/lib/assistant-account-access';
import { say } from '@/lib/toasts';
import { CardMessage } from './sign-in/pieces';

const ASSISTANT_DISCONNECTED = "Builtiz couldn't find this AI assistant. It may already be disconnected.";
const CHANGE_UNCONFIRMED = "Builtiz couldn't confirm the permission change. Reload to check access and try again if needed.";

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
  const { shown: zone } = useTimeZone();
  const [asking, setAsking] = useState<Assistant | null>(null);
  const [checking, setChecking] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const heading = useRef<HTMLDivElement>(null);
  // The button that opened a dialog, so the keyboard goes back to it when the dialog closes.
  const opener = useRef<HTMLElement | null>(null);
  // After the dialog's own focus handling, which runs as it unmounts and would leave the keyboard on the page.
  const backToOpener = () => window.setTimeout(() => opener.current?.isConnected && opener.current.focus(), 50);
  const open = (then: () => void) => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    then();
  };

  // Each list read supersedes older ones; a successful local change also invalidates reads already in flight.
  // Return reads leave the account choices in an open permission review alone.
  const assistantReads = useRef(0);
  const fullReads = useRef(0);
  const fullPending = useRef(false);
  const emailSaves = useRef(0);
  const reviewing = useRef(false);
  const focusBeforeRead = useRef<HTMLElement | null>(null);
  useEffect(() => {
    // The first setup disappears once a grant arrives. If its focused control went with it, move focus to the heading.
    const before = focusBeforeRead.current;
    focusBeforeRead.current = null;
    if (before && !before.isConnected && document.activeElement === document.body) heading.current?.focus();
  }, [assistants]);
  const receiveAssistants = useCallback((list: Awaited<ReturnType<typeof listAssistants>>) => {
    setChecking(false);
    const before = document.activeElement;
    focusBeforeRead.current = before instanceof HTMLElement && heading.current?.parentElement?.contains(before) ? before : null;
    if (list.kind === 'ok') {
      setAssistants(list.value);
      setRefreshFailed(false);
    } else if (list.kind !== 'signed_out') {
      // Keep a list the person has already read if a refresh fails. Offer another check without asking them to reconnect.
      setAssistants((before) => before?.length ? before : null);
      setRefreshFailed(true);
    }
  }, []);
  const load = useCallback(async () => {
    const full = ++fullReads.current;
    const mine = ++assistantReads.current;
    const beforeEmails = emailSaves.current;
    fullPending.current = true;
    setChecking(true);
    const [list, accounts, me] = await Promise.all([
      listAssistants(),
      listSocialAccounts().then((answer) => answer.accounts).catch(() => null),
      fetchMe().catch(() => null),
    ]);
    if (full !== fullReads.current) return null;
    fullPending.current = false;
    setSocialAccounts(accounts);
    if (beforeEmails === emailSaves.current) setEmails(assistantPostEmailsOf(me));
    if (mine !== assistantReads.current) return null;
    receiveAssistants(list);
    return list.kind === 'ok' ? list.value : null;
  }, [receiveAssistants]);
  useEffect(() => {
    void load();
    return () => {
      fullReads.current += 1;
      assistantReads.current += 1;
      fullPending.current = false;
    };
  }, [load]);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);
  // A new row appears only once the assistant has collected its sign-in. Check on return, then once more to
  // allow for a provider finishing a little later. No repeat polling while the person works here.
  const checkConnections = useCallback(async () => {
    if (fullPending.current) return;
    const mine = ++assistantReads.current;
    const beforeEmails = emailSaves.current;
    setChecking(true);
    // Allow can also change the email setting or include social accounts connected in another tab.
    const [list, accounts, me] = await Promise.all([
      listAssistants(),
      reviewing.current ? null : listSocialAccounts().then((answer) => answer.accounts).catch(() => null),
      reviewing.current ? null : fetchMe().catch(() => null),
    ]);
    if (mine !== assistantReads.current) return;
    if (!reviewing.current) {
      if (accounts !== null) setSocialAccounts(accounts);
      if (me !== null && beforeEmails === emailSaves.current) setEmails(assistantPostEmailsOf(me));
    }
    receiveAssistants(list);
  }, [receiveAssistants]);
  useEffect(() => readOnReturn({ document, window }, () => void checkConnections()), [checkConnections]);

  const afterAssistantChange = () => {
    assistantReads.current += 1;
    setChecking(false);
  };

  const disconnect = async (assistant: Assistant) => {
    const answer = await disconnectAssistant(assistant.id);
    if (answer.kind === 'signed_out') return;
    if (answer.kind === 'refused' && answer.status !== 408 && answer.status !== 404) {
      say(answer.message, { tone: 'failed' });
      return;
    }
    let connections = assistants;
    if (answer.kind === 'ok' || (answer.kind === 'refused' && answer.status === 404)) {
      afterAssistantChange();
      setAssistants((list) => list?.filter((other) => other.id !== assistant.id) ?? list);
    } else {
      // A lost response can follow a successful disconnect. Never repeat the request.
      connections = await load();
      if (!connections || connections.some(item => item.id === assistant.id)) {
        say(connections ? `${assistant.name} is still connected.` : "Builtiz couldn't confirm the disconnection. Check connections before trying again.", { tone: 'failed' });
        return;
      }
    }
    // The same client can reconnect with a new ID while the first disconnect is in flight.
    const another = connections?.some(item => item.id !== assistant.id && item.name === assistant.name);
    say(another
      ? `Connection removed. Another connection named ${assistant.name} is still listed.`
      : `Removed this connection to ${assistant.name}.`, { tone: 'worked' });
    heading.current?.focus();
  };

  const linkedAccount = target
    ? socialAccounts?.find(account => account.id === target.accountId && account.state !== 'disconnected')
    : undefined;
  const linkedAssistant = target && linkedAccount ? assistants?.find(assistant => assistant.id === target.assistantId) : undefined;
  const editing = changing ?? linkedAssistant;
  const permissionReviewOpen = Boolean(editing || asking);
  useEffect(() => {
    reviewing.current = permissionReviewOpen;
  }, [permissionReviewOpen]);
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
        <p role="status" className="text-body font-semibold [overflow-wrap:anywhere] empty:sr-only">
          {refreshFailed ? '' : assistants?.length === 1 ? `${assistants[0]!.name} is connected` : assistants?.length ? `${assistants.length} AI assistants connected` : ''}
        </p>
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
            <Button variant="outline" size="sm" disabled={checking} onClick={() => void load()}>
              Try again
            </Button>
          </CardMessage>
        ) : (
          <>
            {refreshFailed ? (
              <CardMessage tone="problem">Builtiz couldn't check your AI assistants. The connections shown may have changed.</CardMessage>
            ) : null}
            {assistants.length > 0 ? (
              <>
                <AssistantDraftRequest place="settings" noSocialAccounts={socialAccounts !== null && !socialAccounts.some(account => account.state !== 'disconnected')} />
                <p className="text-body text-ink-secondary">{ASSISTANTS_PROMISE} {MCP_REDISCOVER}</p>
                <p className="text-xs text-muted-foreground">Activity times update at most once an hour.</p>
              </>
            ) : null}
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
                <EmailsSwitch on={emails} onSaved={(saved) => {
                  emailSaves.current += 1;
                  setEmails(saved);
                }} />
              </div>
            ) : null}
            <ConnectLine
              first={assistants.length === 0}
              showXReview={socialAccounts?.some(account => account.network === 'x' && canChooseAssistantPostingAccount(account))}
              choices={choices}
              checking={checking}
              onCheck={refreshFailed ? undefined : () => void load()}
            />
            {refreshFailed ? (
              <Button variant="outline" size="sm" className="min-h-11 self-start" disabled={checking} onClick={() => void load()}>
                {checking ? 'Checking…' : 'Check connections'}
              </Button>
            ) : null}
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
            afterAssistantChange();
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
          className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto]"
          onCloseAutoFocus={(event) => {
            // After Keep connected or Escape, back to the row's "…"; after Disconnect the row is gone and the
            // keyboard goes to the section's heading (`disconnect`).
            event.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
          }}
        >
          {asking ? (
            <>
              <AlertDialogHeader role="region" aria-label="Connection details" tabIndex={0} className="min-h-0 overflow-y-auto overscroll-contain [overflow-wrap:anywhere]">
                <AlertDialogTitle>Disconnect {asking.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  <span className="block">{asking.address}</span>
                  <span className="mb-3 block">{connectedLine(asking.connectedAt, Date.now(), zone)}</span>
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

/** The general MCP connection, with optional help from a recently verified client's official documentation. */
export function ConnectLine({ first, choices, showXReview = false, checking = false, onCheck }: {
  first: boolean;
  choices: PickerChoice[];
  showXReview?: boolean;
  checking?: boolean;
  onCheck?: () => void;
}) {
  const [address, setAddress] = useState('');
  const [chosen, setChosen] = useState('');
  const [query, setQuery] = useState('');
  const selectId = useId();
  const resultsId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const resultListRef = useRef<HTMLDivElement>(null);
  const stepRef = useRef<HTMLParagraphElement>(null);
  const focusAfterChoice = useRef(false);
  const searchable = choices.length > 8;
  const another = { id: 'another', name: 'Another assistant' };
  const choice = choices.find((one) => one.id === chosen);
  const activeChoice = chosen === another.id ? another : choice;
  const hasSelection = !!activeChoice;
  const matchingChoices = searchable ? assistantOrder(choices.filter((one) => matchesAssistant(one, query))) : [...choices].sort(byAssistantName);

  useEffect(() => {
    setAddress(serverAddress(window.location.origin));
  }, []);
  useEffect(() => {
    if (!focusAfterChoice.current) return;
    focusAfterChoice.current = false;
    if (hasSelection) stepRef.current?.focus();
    else searchRef.current?.focus();
  }, [chosen, hasSelection]);

  const selectChoice = (id: string) => {
    if (id === chosen) {
      if (searchable) stepRef.current?.focus();
      return;
    }
    focusAfterChoice.current = searchable;
    setChosen(id);
  };
  const updateSearch = (value: string) => {
    setQuery(value);
    resultListRef.current?.scrollTo({ top: 0 });
  };
  const clearSearch = () => {
    updateSearch('');
    searchRef.current?.focus();
  };
  const choiceButton = ({ id, name }: { id: string; name: string }, className = '') => (
    <Button key={id} type="button" variant={chosen === id ? 'secondary' : 'outline'}
      className={`h-auto min-h-11 min-w-0 whitespace-normal px-2 py-2 leading-tight aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:font-semibold ${className}`}
      aria-pressed={chosen === id} onClick={() => selectChoice(id)}>
      <AssistantLogo id={id} size="picker" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{name}<NewAssistant id={id} className="ml-1" /></span>
    </Button>
  );
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      say(`Copied the ${what}.`, { tone: 'worked' });
    } catch {
      say(`Builtiz couldn't copy the ${what}. Select it and copy it.`, { tone: 'news' });
    }
  };
  const addressReady = isMcpAddress(address);
  const steps = choice && addressReady ? [choice.step, ...choice.more].map((one) => stepWith(one, address)) : [];
  const prefilled = setupAction(choice, address)?.prefilled;
  const manual = (
    <div className="flex min-w-0 flex-col gap-2">
      {choice ? steps.map(({ words, copy: value, download }, index) => (
        <div key={index} className="space-y-1.5">
          <p className="text-body text-ink-secondary">{wordsWithCode(words)}</p>
          {value ? (
            <CopyLine text={value} what={isMcpAddress(value) ? 'the address' : `command ${index + 1}`} onCopy={() => void copy(value, isMcpAddress(value) ? 'address' : 'command')} />
          ) : null}
          {download ? <a href={download} download className="inline-flex min-h-11 items-center text-body font-medium text-link underline">{downloadLabel(download)}</a> : null}
        </div>
      )) : (
        <>
          <p className="text-body text-ink-secondary">{MCP_REQUIREMENTS}</p>
          <p className="text-body text-ink-secondary">Add Builtiz to your assistant using this address.</p>
          {addressReady ? <CopyLine text={address} what="the address" onCopy={() => void copy(address, 'address')} /> : null}
          <p className="text-body text-ink-secondary">Follow your assistant’s own connection guide. Compatibility may vary.</p>
          <AssistantConfig formats={remoteSettings(address).map(({ key, text }) => ({
            key, example: <CopyLine text={text} what={`the ${key} example`} onCopy={() => void copy(text, 'example')} />,
          }))} />
        </>
      )}
    </div>
  );
  const instructions = (
    <div className="flex flex-col gap-3">
      {choices.length ? (
        <div role="group" aria-labelledby={selectId} className="flex min-w-0 flex-col gap-2">
          <p id={selectId} className="text-body font-semibold">Which assistant do you use?</p>
          {searchable && activeChoice ? (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {choiceButton(activeChoice, 'flex-1')}
              <Button type="button" variant="ghost" className="min-h-11 text-link underline" onClick={() => selectChoice('')}>Change assistant</Button>
            </div>
          ) : searchable ? (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-secondary" aria-hidden="true" />
                  <Input ref={searchRef} type="search" aria-label="Search assistants" aria-controls={resultsId}
                    className="min-h-11 pl-9" placeholder="Search assistants" value={query}
                    onChange={(event) => updateSearch(event.target.value)} />
                </div>
                {query && <Button variant="ghost" type="button" className="min-h-11" onClick={clearSearch}>Clear search</Button>}
              </div>
              <p role="status" className="text-xs text-ink-secondary">
                {matchingChoices.length === 0 ? 'No matching assistants. Try another name or use the general setup below.' :
                  `${matchingChoices.length} ${matchingChoices.length === 1 ? 'assistant' : 'assistants'}`}
              </p>
              <div id={resultsId} ref={resultListRef} className="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto p-1 [scrollbar-width:thin] max-[21rem]:grid-cols-1">
                {matchingChoices.map((one) => choiceButton(one))}
              </div>
              {choiceButton(another)}
            </>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {[...matchingChoices, another].map((one) => choiceButton(one, 'last:odd:col-span-2'))}
            </div>
          )}
        </div>
      ) : null}
      {activeChoice || !choices.length ? (
      <ol key={chosen} className="flex flex-col gap-3">
        <li className="flex min-w-0 flex-col gap-2">
          <p ref={stepRef} tabIndex={searchable ? -1 : undefined} className="scroll-mt-20 rounded-sm text-body font-semibold">1. Add Builtiz{choice ? ` to ${choice.name}` : ''}</p>
          {!addressReady ? address ? (
            <p className="text-body text-ink-secondary">The connection address is unavailable. Ask for help.</p>
          ) : <Skeleton className="h-10 w-full" /> : null}
          {choice?.setupLink ? <AssistantLaunch key={choice.id} provider={choice} address={address} /> : null}
          {prefilled ? (
            <details>
              <summary className="min-h-11 cursor-pointer py-3 text-body font-medium text-link underline">
                {choice?.id === 'claude-code' ? 'Use the terminal instead' : 'Set up manually'}
              </summary>
              {manual}
            </details>
          ) : manual}
          {choice?.sourceUrl ? <a href={choice.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center self-start text-body font-medium text-link underline underline-offset-2">Official setup guide for {choice.name}</a> : null}
          <p role="status" className="sr-only">{choice ? `Setup help for ${choice.name} below.` : 'General setup instructions.'}</p>
        </li>
        <li>
          <p className="text-body font-semibold">2. Approve access</p>
          <p className="mt-1 text-body text-ink-secondary">{MCP_ALLOW} New connections start with Drafts only.</p>
          {showXReview ? <p className="mt-1 text-body text-ink-secondary">{X_ASSISTANT_ACCESS}</p> : null}
          <p className="mt-1 text-body text-ink-secondary">{MCP_SAVED_ACCESS}</p>
        </li>
        <li className="flex min-w-0 flex-col gap-1.5">
          <p className="text-body font-semibold">3. Check your connection</p>
          {choice?.checkHint ? <p className="text-body text-ink-secondary">{choice.checkHint}</p> : null}
          <CopyLine text={MCP_CHECK} what="the question" onCopy={() => void copy(MCP_CHECK, 'question')} />
          <p className="text-body text-ink-secondary">{MCP_RESULT}</p>
          {first ? <p className="text-body text-ink-secondary">{MCP_REDISCOVER}</p> : null}
        </li>
      </ol>
      ) : null}
      {onCheck ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-body text-ink-secondary">Builtiz checks for your connection when you come back.</p>
          <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={checking} onClick={onCheck}>
            {checking ? 'Checking…' : 'Check connections'}
          </Button>
        </div>
      ) : null}
      {process.env.BUILTIZ_SITE_URL ? (
        <a href={`${process.env.BUILTIZ_SITE_URL}/assistants`} className="self-start rounded-sm py-2 text-body font-semibold text-link underline pointer-coarse:min-h-11">All AI assistant guides</a>
      ) : null}
    </div>
  );
  return first ? (
    <div className="flex flex-col gap-3">
      <h3 className="text-body font-semibold">Connect an AI assistant</h3>
      {instructions}
    </div>
  ) : (
    <details className="group border-t">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md py-2 text-body font-semibold hover:underline [&::-webkit-details-marker]:hidden">
        Connect another AI assistant
        <ChevronDown className="ml-auto size-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
      </summary>
      {instructions}
    </details>
  );
}

/** One line of text to copy: an address, a command, or a few lines of settings. */
function CopyLine({ text, what, onCopy }: { text: string; what: string; onCopy: () => void }) {
  const pathStart = isMcpAddress(text) ? text.lastIndexOf('/mcp') : -1;
  return (
    <div className="flex min-w-0 items-start gap-2">
      <code className="min-w-0 flex-1 rounded-md bg-secondary px-2.5 py-2 text-body whitespace-pre-wrap [overflow-wrap:anywhere]">
        {pathStart > 0 ? <>{text.slice(0, pathStart)}<wbr />{text.slice(pathStart)}</> : commandWords(text)}
      </code>
      <Button variant="secondary" className="min-h-11" onClick={onCopy}>
        <Copy className="size-4" aria-hidden="true" />
        Copy<span className="sr-only">{` ${what}`}</span>
      </Button>
    </div>
  );
}

/** Show the first few destinations by name and offer the rest in the same row. */
const ACCOUNTS_SHOWN = 4;

/**
 * One assistant (lib/assistants.ts `rowWords`): its mark, name and address, then what it may do and where, and a line
 * with an amber sign for each thing the person must do before it can post. The recorded activity time sits beside the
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
      <p className={`col-[2/-1] text-xs text-muted-foreground [overflow-wrap:anywhere] sm:hidden ${onThisComputer(assistant.address) ? 'first-letter:uppercase' : ''}`}>
        {assistant.address}
      </p>
      <p className="col-[2/-1] text-xs text-muted-foreground">{row.time}</p>
      {row.reach?.kind === 'drafts' ? <p className="col-[2/-1] text-body text-ink-secondary">Drafts only</p> : null}
      {row.reach?.kind === 'line' ? <p className="col-[2/-1] text-body text-ink-secondary">{row.reach.words}</p> : null}
      {row.reach?.kind === 'accounts' ? <MayPostTo accounts={row.reach.accounts} /> : null}
      {assistant.canReadSavedContent ? <p className="col-[2/-1] text-body text-ink-secondary">Can read saved templates and account groups</p> : assistant.canReadSavedContent === false ? (
        <p className="col-[2/-1] text-body text-ink-secondary">Access to saved templates and account groups is off. Use Change to allow it.</p>
      ) : null}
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
              <Link href={reconnectAddress(account.id)} className="font-semibold text-link underline">
                Reconnect {shownName(account)} on {RULES[account.network].name}
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** Show destination identities in words so touch and keyboard users can review posting access. */
function MayPostTo({ accounts }: { accounts: SocialAccount[] }) {
  const shown = accounts.slice(0, ACCOUNTS_SHOWN);
  const remaining = accounts.slice(ACCOUNTS_SHOWN);
  const accountList = (items: SocialAccount[]) => (
    <ul className="grid gap-1.5 sm:grid-cols-2">
      {items.map(account => (
        <li key={account.id} className="flex min-w-0 items-center gap-2">
          <AccountPicture network={account.network} avatarUrl={account.avatarUrl} size="avatar" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {mayPostToName(account)}
            {account.network === 'x' ? <span className="block text-sm text-muted-foreground">{xAssistantAccountLabel(account.id)}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="col-[2/-1] flex min-w-0 flex-col gap-1.5 text-body text-ink-secondary">
      <p>{MAY_POST_TO} {accounts.length} {accounts.length === 1 ? 'account' : 'accounts'}</p>
      {accountList(shown)}
      {remaining.length > 0 ? (
        <details className="rounded-sm">
          <summary className="w-fit cursor-pointer rounded-sm font-medium text-link underline underline-offset-2 pointer-coarse:min-h-11">
            Show {remaining.length} more {remaining.length === 1 ? 'account' : 'accounts'}
          </summary>
          <div className="mt-1">{accountList(remaining)}</div>
        </details>
      ) : null}
    </div>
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
  const [savedContent, setSavedContent] = useState(assistant.canReadSavedContent ?? false);
  const [posting, setPosting] = useState(() => !!account && accountMayPost(assistant, account.id));
  const postingChanged = account ? posting !== accountMayPost(original, account.id) : true;
  const cannotGrant = account?.network === 'tiktok';
  const savedContentChanged = !account && original.canReadSavedContent !== undefined && savedContent !== original.canReadSavedContent;
  const change = account ? changeAccountPosting(original, account.id, posting) : settingsAccessChange(original, choice, socialAccounts, savedContent);
  const [requiresReload, setRequiresReload] = useState(false);
  const missingDestination = !account && choice.canPost && socialAccounts?.some(canChooseAssistantPostingAccount) &&
    !socialAccounts.some(item => canChooseAssistantPostingAccount(item) && choice.socialAccountIds.includes(item.id));
  const saveDisabled = requiresReload || !change || !postingChanged || Boolean(cannotGrant && posting);
  const accountCheckbox = useRef<HTMLInputElement>(null);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const formId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  const problemRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) problemRef.current?.focus();
  }, [problem]);
  const save = async () => {
    if (waiting || saveDisabled || !change) return;
    setWaiting(true);
    setProblem(null);
    const { canPost, socialAccountIds, address, name } = original;
    const expectedAccess = { canPost, socialAccountIds, address, name, canReadSavedContent: original.canReadSavedContent };
    const answer = await saveAssistantAccess(assistant.id, { ...change, expectedAccess });
    // A timeout does not tell us which permissions are active. Read them back without retrying the change.
    if (answer.kind === 'unreachable' || (answer.kind === 'refused' && (answer.status === 409 || answer.status === 408))) {
      const connections = await reload();
      if (!connections) {
        setRequiresReload(true);
        setProblem(CHANGE_UNCONFIRMED);
        setWaiting(false);
        return;
      }
      const latest = connections.find(item => item.id === assistant.id);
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
      setSavedContent(latest.canReadSavedContent ?? false);
      setPosting(!!account && accountMayPost(latest, account.id));
      setProblem(answer.kind === 'refused' && answer.status === 409
        ? 'Assistant access changed. Review the current permissions before saving.'
        : "Builtiz couldn't confirm the change. Review the current permissions before saving.");
      setWaiting(false);
      return;
    }
    if (answer.kind === 'ok') {
      if (savedContentChanged && answer.value.canReadSavedContent !== savedContent) {
        setProblem('Builtiz could not confirm saved template and group access. Reload this page to check the setting.');
        setRequiresReload(true);
        setWaiting(false);
        return;
      }
      if (answer.value.address !== original.address || answer.value.name !== original.name) {
        await reload();
        onIdentityChanged('This assistant’s identity changed. Reopen its settings and check its name and address before changing access.');
        return;
      }
      setWaiting(false);
      if (account && accountMayPost(answer.value, account.id) !== posting) {
        setRequiresReload(true);
        setProblem("Builtiz couldn't confirm that permission change. Reload this page to check the current permissions.");
        return;
      }
      onSaved(answer.value);
    } else {
      setWaiting(false);
      if (answer.kind === 'refused' && answer.status === 404 && answer.message !== ASSISTANT_DISCONNECTED) {
        setRequiresReload(true);
        setProblem(CHANGE_UNCONFIRMED);
      } else if (answer.kind !== 'signed_out') {
        setProblem(answer.message);
      }
    }
  };
  return (
    <Dialog open onOpenChange={(open) => (open || waiting ? undefined : onClose())}>
      {/* Only the review scrolls. A long account list must not cover the actions or a focused input. */}
      <DialogContent
        showCloseButton={false}
        className="max-h-[90dvh] grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] gap-0 overflow-hidden p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          const checkbox = accountCheckbox.current;
          if (checkbox && !checkbox.disabled) checkbox.focus();
          else titleRef.current?.focus();
        }}
      >
        <div className="relative min-h-0 overflow-y-auto overscroll-contain scroll-py-3 p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle ref={titleRef} tabIndex={-1} className="mr-11 leading-snug [overflow-wrap:anywhere]">
              {account ? `Manage posting access for ${original.name}` : `Change what ${original.name} may do`}
            </DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {account ? `${RULES[account.network].name} · ${shownName(account)}` : changeLine(original)}
            </DialogDescription>
            <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{original.address}</p>
            {/* Moved here from the row, which says only when it was last used. */}
            <p className="text-xs text-muted-foreground">{connectedLine(original.connectedAt, Date.now(), zone)}</p>
            <DialogClose asChild>
              <Button variant="ghost" size="icon-sm" className="absolute right-2 top-2 pointer-coarse:size-11" disabled={waiting}>
                <X aria-hidden="true" /><span className="sr-only">Close</span>
              </Button>
            </DialogClose>
          </DialogHeader>
          <form
            id={formId}
            className="mt-4 flex min-w-0 flex-col gap-4"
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
            {!account && original.canReadSavedContent !== undefined ? (
              <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-foreground" checked={savedContent}
                  disabled={waiting} onChange={event => setSavedContent(event.target.checked)} />
                <span className="min-w-0">
                  <span className="block text-body font-semibold">Allow access to saved templates and groups</span>
                  <span className="block text-body text-muted-foreground">This assistant can read saved template text, group names and their accounts. Turn off access here at any time.</span>
                </span>
              </label>
            ) : null}
            {missingDestination && !change ? (
              <p className="text-body text-muted-foreground">Choose at least 1 social account to allow posting.</p>
            ) : null}
            {cannotGrant ? <p className="text-body text-muted-foreground">Schedule TikTok posts in Builtiz.</p> : null}
            {account?.network === 'x' ? (
              <p className="text-body text-muted-foreground">
                {xAssistantAccountLabel(account.id)}. {X_ASSISTANT_ACCESS}
              </p>
            ) : null}
            {account && posting && !cannotGrant ? (
              <p className="text-body text-muted-foreground">
                {choicesFor(original) === CHOICES ? `${SHARED_ASSISTANT_ACCESS} ` : null}{choicesFor(original)[0].hint}
              </p>
            ) : null}
            {account && posting && !cannotGrant && !original.canPost ? <p className="text-body text-muted-foreground">{changeLine(original)}</p> : null}
            {account ? (
              <Link href={account.state === 'needs_reconnecting' ? reconnectAddress(account.id) : socialAccountAccessHref(account.id)} className="text-body font-semibold text-link underline [overflow-wrap:anywhere]">
                {account.state === 'needs_reconnecting' ? `Reconnect ${shownName(account)} on ${RULES[account.network].name}` : 'View account permissions'}
              </Link>
            ) : null}
            <p className="text-body text-muted-foreground">
              Removing posting access still lets the assistant read and edit drafts. Already scheduled posts stay on the calendar.
              {' '}<Link className="font-semibold text-link underline" href="/calendar">View Calendar</Link>
            </p>
            {problem ? (
              <div ref={problemRef} tabIndex={-1} className="rounded-lg">
                <CardMessage tone="problem">
                  {problem}{' '}
                  {requiresReload ? <Button type="button" variant="outline" size="sm" onClick={() => window.location.reload()}>Reload page</Button> : null}
                </CardMessage>
              </div>
            ) : null}
          </form>
        </div>
        <DialogFooter className="m-0 grid grid-cols-2 bg-popover p-3 sm:flex sm:px-6">
          <Button type="button" variant="secondary" className="h-auto min-h-11 whitespace-normal px-2" disabled={waiting} onClick={onClose}>
            Keep as it is
          </Button>
          <Button type="submit" form={formId} className="h-auto min-h-11 whitespace-normal px-2" disabled={saveDisabled} aria-disabled={waiting || undefined}>
            {waiting ? 'Saving…' : 'Save changes'}
          </Button>
        </DialogFooter>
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
