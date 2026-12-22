'use client';

import { useRouter } from 'next/navigation';
import type { Connected, SocialAccount, TelegramChat } from '@builtiz/contracts';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { refreshCalendar } from '../lib/calendar-store';
import { closeConnectForm, type OpenForm } from '../lib/connect-form';
import { newTimesButton } from '../lib/missed-posts';
import { ownedBy } from '../lib/owned-work';
import { rereadOpenPost } from '../lib/post-actions';
import { refreshPostLists } from '../lib/posts-store';
import { theSession } from '../lib/session-store';
import { shownName } from '../lib/shown-name';
import { connectedWords, connectKind, formKind, formWords } from '../lib/social-accounts';
import { connectAndSettle, ConnectRefused, connectTelegram, findTelegramChats, listSocialAccounts } from '../lib/social-accounts-api';
import { loadSocialAccounts, socialAccountConnected, useSocialAccounts } from '../lib/social-accounts-store';
import { giveNewTimesNow } from '../lib/social-post-actions';
import {
  BOTFATHER_ADDRESS,
  TELEGRAM_WEB_ADDRESS,
  ambiguousTelegramChats,
  chatLine,
  checkBeforeConnecting,
  checkBeforeFinding,
  connectFindsFirst,
  emptiesToken,
  firstChoice,
  foundWords,
  isThisChat,
  opensTyping,
  TELEGRAM_WORDS as W,
  telegramFieldOf,
  telegramProblemWords,
  typesAfterFind,
  type TelegramProblem,
  type TelegramStep,
} from '../lib/telegram-connect';
import { useTimeZone } from '../lib/time-zone';
import { socialAccountAccessHref } from '../lib/social-account-access';
import { say } from '../lib/toasts';
import { CardMessage, Field, MainButton, PasswordInput } from './sign-in/pieces';

/** How long the message about posts that need a new time stays: long enough to read and to press its button. */
const NEW_TIMES_MS = 30_000;

interface Shown {
  problem: TelegramProblem;
  step: TelegramStep;
  /** The channel or group it is about, as the person knows it, kept so the sentence does not change while they type. */
  chat: string;
  /** `limited`: the seconds Telegram asked Builtiz to wait, when it said. */
  retryAfter?: number;
}

/**
 * The form that connects Telegram, or reconnects a Telegram account: the person's own bot posts in their channel or
 * group. Numbered steps quote Telegram's labels; one field takes the bot token; "Find my channels" lists the chats the
 * bot was added to (the only one found is chosen), or the person types its @name. A reconnect knows its chat, so it
 * asks only for the token. The token lives only in this form's own state while it is open: it is sent with Find and
 * Connect, never kept in a store or the browser, and emptied once connected. A token edited after Find throws the
 * list away, and an answer that comes after the edit is dropped. Rules and words: lib/telegram-connect.ts.
 */
export function TelegramDialog({ asked }: { asked: OpenForm }) {
  const router = useRouter();
  const social = useSocialAccounts();
  const zone = useTimeZone();
  // Everything this form sends belongs to the account that opened it.
  const [owner] = useState(() => theSession().account());
  const [account] = useState<SocialAccount | null>(() => social.accounts.find((row) => row.id === asked.accountId) ?? null);
  const kind = formKind(account);
  const reconnect = account !== null;
  const words = formWords(kind, account ? shownName(account) : '');
  const title = account ? words.title : W.title;

  const [token, setToken] = useState('');
  const [chats, setChats] = useState<TelegramChat[] | null>(null);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [typed, setTyped] = useState('');
  const [shown, setShown] = useState<Shown | null>(null);
  const [waiting, setWaiting] = useState<TelegramStep | null>(null);
  /** Counts the token's changes: a Find answer for an older token is dropped. */
  const turn = useRef(0);
  const open = useRef(true);
  const tokenField = useRef<HTMLInputElement>(null);
  const chatField = useRef<HTMLInputElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const typeChatButton = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLFieldSetElement>(null);
  const connected = useRef<string | null>(null);
  const ids = {
    problem: useId(),
    steps: useId(),
    found: useId(),
    chatHint: useId(),
  };
  const ambiguousChats = ambiguousTelegramChats(chats ?? []);
  const needsExactChat = ambiguousChats.size > 0 && ambiguousChats.size === chats?.length;
  const chosen = chats?.find((chat) => chat.id === chosenId && !ambiguousChats.has(chat.id)) ?? null;
  const field = shown ? telegramFieldOf(shown.problem, shown.step, reconnect) : null;

  // Set on each mount too: React's development run mounts twice, and an answer for a closed form is dropped.
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const focusField = (to: ReturnType<typeof telegramFieldOf>) =>
    requestAnimationFrame(() => {
      if (to === 'token') tokenField.current?.focus();
      else if (to === 'chat') (chatField.current ?? listRef.current?.querySelector<HTMLInputElement>('input:not(:disabled)'))?.focus();
      else if (to === 'find') (chatField.current ?? findButton.current)?.focus();
    });

  const refuse = (problem: TelegramProblem, step: TelegramStep, chat = '', retryAfter?: number) => {
    setShown({ problem, step, chat, ...(retryAfter !== undefined ? { retryAfter } : {}) });
    if (emptiesToken(problem)) setToken('');
    if (opensTyping(problem)) setTyping(true);
    focusField(telegramFieldOf(problem, step, reconnect));
  };

  const onToken = (value: string) => {
    setToken(value);
    // A list found with another token is not this bot's.
    turn.current += 1;
    if (chats !== null) {
      setChats(null);
      setChosenId(null);
    }
    if (shown?.step === 'find' || telegramFieldOf(shown?.problem ?? 'other', 'connect', reconnect) === 'token') setShown(null);
  };

  const find = async () => {
    if (waiting) return;
    const checked = checkBeforeFinding(token);
    if (!checked.ok) return refuse(checked.problem, 'find');
    setShown(null);
    setWaiting('find');
    const mine = turn.current;
    const calls = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), { find: (botToken: string) => findTelegramChats(botToken, owner) });
    try {
      const found = await calls.find(checked.token);
      if (!open.current || mine !== turn.current) return;
      setWaiting(null);
      setChats(found);
      const ambiguous = ambiguousTelegramChats(found);
      const choices = found.filter((chat) => !ambiguous.has(chat.id));
      // Keep a choice automatic only when Telegram found exactly one chat.
      setChosenId(choices.length === found.length ? firstChoice(found) : null);
      // Ask for a fresh number when all the chats look alike.
      const type = typesAfterFind(choices.length);
      if (type && ambiguous.size > 0) setTyped('');
      setTyping(type);
      requestAnimationFrame(() => (type ? chatField.current : (listRef.current?.querySelector<HTMLInputElement>('input:not(:disabled)') ?? typeChatButton.current))?.focus());
    } catch (failure) {
      if (!open.current || mine !== turn.current) return;
      setWaiting(null);
      refuse(failure instanceof ConnectRefused ? failure.problem : 'other', 'find', '', failure instanceof ConnectRefused ? failure.retryAfter : undefined);
    }
  };

  const onConnected = (result: Connected, before: readonly SocialAccount[]) => {
    socialAccountConnected(result.account);
    refreshPostLists();
    refreshCalendar();
    void rereadOpenPost(result.account.id, owner);
    connected.current = result.account.id;
    closeConnectForm();
    const said = connectedWords(result, connectKind(before, result.account.id));
    const reconnected = { accountId: result.account.id };
    say(
      said.words,
      said.newTimes
        ? {
            tone: 'worked',
            duration: NEW_TIMES_MS,
            action: {
              label: newTimesButton(result.stillOnHold),
              onClick: () => void giveNewTimesNow(owner, zone.shown, reconnected),
            },
          }
        : {
            tone: 'worked',
            action: {
              label: 'View permissions',
              onClick: () => {
                if (theSession().stillSignedInAs(owner)) router.push(socialAccountAccessHref(result.account.id));
              },
            },
          },
    );
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (waiting) return;
    // A good token and no chat yet: Connect finds the chats first, one press fewer.
    if (
      checkBeforeFinding(token).ok &&
      connectFindsFirst({
        reconnect,
        typing,
        listed: chats !== null,
        chosen: chosen !== null,
      })
    )
      return void find();
    const checked = checkBeforeConnecting({
      token,
      reconnect,
      typing,
      typed,
      chosen,
    });
    if (!checked.ok) return refuse(checked.problem, 'connect', typing ? typed.trim() : '');
    setShown(null);
    setWaiting('connect');
    const before = social.accounts;
    // The chat a problem names: the account's, the one typed as Builtiz read it, or the one chosen by its title.
    const about = account ? shownName(account) : typing ? (checked.chat ?? typed.trim()) : chosen ? (chosen.username ? `@${chosen.username}` : chosen.title) : '';
    const calls = ownedBy(owner, () => (theSession().stillSignedInAs(owner) ? owner : null), {
      connect: () => connectTelegram(account ? { botToken: checked.token, socialAccountId: account.id } : { botToken: checked.token, handle: checked.chat! }, owner),
      list: () => listSocialAccounts(owner),
    });
    try {
      const result = await connectAndSettle(
        { connect: () => calls.connect(), list: () => calls.list() },
        { handle: checked.chat ?? '', appPassword: '' },
        before,
        isThisChat({
          reconnectId: account?.id ?? null,
          chat: checked.chat,
          chatId: !typing && chosen ? chosen.id : null,
        }),
      );
      // The token has done its job here: Builtiz keeps its own copy, this form keeps none.
      setToken('');
      onConnected(result, before);
    } catch (failure) {
      setWaiting(null);
      const next = failure instanceof ConnectRefused ? failure.problem : 'other';
      if (next === 'not_known') loadSocialAccounts(true);
      refuse(next, 'connect', about, failure instanceof ConnectRefused ? failure.retryAfter : undefined);
    }
  };

  const sentence = shown ? telegramProblemWords(shown.problem, shown.step, shown.chat, kind, shown.retryAfter) : null;
  const problemAt = (where: 'token' | 'chat' | 'find') =>
    field === where && sentence ? (
      <p id={ids.problem} role="alert" className="mt-1.5 text-body text-not-posted-foreground">
        {sentence}
      </p>
    ) : null;
  const busy = waiting !== null;

  return (
    <Dialog open onOpenChange={(next) => (next || busy ? undefined : closeConnectForm())}>
      <DialogContent
        className="max-h-[90dvh] gap-4 overflow-y-auto"
        closeDisabled={busy}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          tokenField.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          const row = connected.current ? document.querySelector<HTMLElement>(`[data-account="${CSS.escape(connected.current)}"]`) : null;
          const opener = asked.opener?.isConnected ? asked.opener : null;
          const to =
            row ?? opener ?? document.querySelector<HTMLElement>('[data-main-action]') ?? document.querySelector<HTMLElement>('[data-accounts-list]') ?? document.querySelector<HTMLElement>('main h1');
          if (!to) return;
          event.preventDefault();
          if (to instanceof HTMLHeadingElement) to.tabIndex = -1;
          to.focus();
        }}
      >
        <div className="flex flex-col gap-1.5 pr-8 pointer-coarse:pr-12">
          <DialogTitle className="text-title font-bold [overflow-wrap:anywhere]">{title}</DialogTitle>
          <DialogDescription className="text-body text-ink-secondary">{reconnect ? W.reconnectDescription : W.description}</DialogDescription>
        </div>
        <form className="flex flex-col gap-3.5" noValidate aria-busy={busy || undefined} onSubmit={(event) => void submit(event)}>
          {reconnect ? null : (
            <div id={ids.steps} className="flex flex-col gap-2 rounded-lg bg-background px-3 py-2.5 text-body text-ink-secondary">
              <ol className="flex list-decimal flex-col gap-1 pl-4">
                <li>
                  {W.stepOpen}{' '}
                  <a
                    href={BOTFATHER_ADDRESS}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-slot="quiet-link"
                    className="rounded-sm text-link underline underline-offset-2 pointer-coarse:py-3.5"
                  >
                    @BotFather
                    <span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  {W.stepOpenEnd}
                </li>
                <li>{W.stepAdmin}</li>
                <li>{W.stepPaste}</li>
              </ol>
              <p>{W.groupNote}</p>
            </div>
          )}
          {account ? (
            <dl className="flex flex-col gap-1.5">
              <dt className="text-body font-semibold">{W.chatLabel}</dt>
              <dd className="[overflow-wrap:anywhere]">{shownName(account)}</dd>
            </dl>
          ) : null}
          <Field label={W.tokenLabel} hint={W.tokenHint}>
            {(props) => (
              <>
                <PasswordInput
                  showLabel="Show bot token"
                  {...props}
                  ref={tokenField}
                  name="bot-token"
                  value={token}
                  readOnly={busy}
                  placeholder={W.tokenExample}
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={300}
                  aria-invalid={field === 'token' || undefined}
                  aria-describedby={[field === 'token' ? ids.problem : null, props['aria-describedby'], reconnect ? null : ids.steps].filter(Boolean).join(' ')}
                  onChange={(event) => onToken(event.target.value)}
                />
                {problemAt('token')}
              </>
            )}
          </Field>

          {reconnect ? null : (
            <div className="flex flex-col gap-2.5">
              {chats === null || chats.length === 0 ? (
                <div className="flex flex-col">
                  <Button
                    ref={findButton}
                    type="button"
                    variant="secondary"
                    size="lg"
                    className="h-10 w-full pointer-coarse:h-11"
                    aria-disabled={busy || undefined}
                    aria-describedby={field === 'find' && !typing ? ids.problem : undefined}
                    onClick={() => void find()}
                  >
                    {waiting === 'find' ? W.finding : W.find}
                  </Button>
                  {typing ? null : problemAt('find')}
                </div>
              ) : null}
              <span role="status" aria-live="polite" className="sr-only">
                {waiting === 'find' ? W.finding : chats !== null ? foundWords(chats.length) : ''}
              </span>

              {chats !== null && chats.length === 0 ? (
                <p id={ids.found} className="text-body text-ink-secondary">
                  {W.noneFound} {W.noneFoundNext}
                </p>
              ) : null}

              {chats !== null && chats.length > 0 && !typing ? (
                <fieldset ref={listRef} className="flex min-w-0 flex-col gap-2" aria-describedby={field === 'chat' ? ids.problem : undefined}>
                  <legend className="mb-1.5 text-body font-semibold">{W.chatsLabel}</legend>
                  {ambiguousChats.size > 0 ? (
                    <p className="text-body text-ink-secondary">Some private chats look the same here. To choose one, type its number from Telegram Web A below.</p>
                  ) : null}
                  {chats.map((chat) => (
                    <label
                      key={chat.id}
                      className="flex min-w-0 cursor-pointer gap-3 rounded-lg border border-border p-3 has-[:checked]:border-foreground has-[:checked]:bg-secondary"
                    >
                      <input
                        type="radio"
                        name="telegram-chat"
                        className="mt-0.5 size-4 shrink-0 accent-foreground"
                        checked={chosenId === chat.id}
                        disabled={busy || ambiguousChats.has(chat.id)}
                        onChange={() => {
                          setChosenId(chat.id);
                          if (field === 'chat') setShown(null);
                        }}
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="text-body font-semibold [overflow-wrap:anywhere]">{chat.title}</span>
                        <span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{chatLine(chat)}
                          {ambiguousChats.has(chat.id) ? ' · Type its number to connect' : null}
                        </span>
                      </span>
                    </label>
                  ))}
                  {problemAt('chat')}
                </fieldset>
              ) : null}

              {typing ? (
                <Field
                  label={W.chatLabel}
                  hint={needsExactChat ? W.matchingChatHint : W.chatHint}
                  aside={
                    <a href={TELEGRAM_WEB_ADDRESS} target="_blank" rel="noopener noreferrer" className="text-body underline">
                      Open Telegram Web A
                    </a>
                  }
                >
                  {(props) => (
                    <>
                      <Input
                        {...props}
                        ref={chatField}
                        name="telegram-chat-name"
                        value={typed}
                        readOnly={busy}
                        placeholder={needsExactChat ? 'Chat number' : W.chatExample}
                        autoComplete="off"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        maxLength={300}
                        aria-invalid={field === 'chat' || undefined}
                        aria-describedby={[field === 'chat' || field === 'find' ? ids.problem : null, props['aria-describedby'], chats?.length === 0 ? ids.found : null].filter(Boolean).join(' ')}
                        onChange={(event) => setTyped(event.target.value)}
                      />
                      {problemAt('chat') ?? problemAt('find')}
                    </>
                  )}
                </Field>
              ) : null}

              {typing && (needsExactChat || !chats?.length) ? null : (
                <div>
                  <Button
                    type="button"
                    variant="link"
                    ref={typeChatButton}
                    className="h-auto p-0 text-body pointer-coarse:py-2"
                    aria-disabled={busy || undefined}
                    onClick={() => {
                      if (busy) return;
                      const next = !typing;
                      setTyping(next);
                      if (field === 'chat' || field === 'find') setShown(null);
                      requestAnimationFrame(() => (next ? chatField.current : (listRef.current?.querySelector<HTMLInputElement>('input:not(:disabled)') ?? findButton.current))?.focus());
                    }}
                  >
                    {typing ? W.chooseInstead : W.typeInstead}
                  </Button>
                </div>
              )}
            </div>
          )}

          {sentence && field === null ? <CardMessage tone="problem">{sentence}</CardMessage> : null}
          <span role="status" aria-live="polite" className="sr-only">
            {waiting === 'connect' ? W.checking : ''}
          </span>
          <div className="flex flex-col gap-2">
            <MainButton waiting={busy} waitingWords={waiting === 'find' ? W.finding : W.checking}>
              {reconnect ? words.button : W.connect}
            </MainButton>
            <Button type="button" variant="secondary" size="lg" className="h-10 w-full" aria-disabled={busy || undefined} onClick={() => (busy ? undefined : closeConnectForm())}>
              {W.close}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
