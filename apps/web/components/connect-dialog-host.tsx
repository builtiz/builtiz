'use client';

import { RULES } from '@builtiz/connectors/rules';
import { lazy, Suspense, useEffect } from 'react';
import { closeConnectForm, useConnectForm } from '../lib/connect-form';

/** The form's code loads only when a form first opens: the frame of every screen carries none of it. */
const ConnectDialog = lazy(() => import('./connect-dialog').then((module) => ({ default: module.ConnectDialog })));
/** The form for a network connected by address (Mastodon): one field, then the person's own sign-in page. */
const AddressDialog = lazy(() => import('./address-dialog').then((module) => ({ default: module.AddressDialog })));
/** Telegram's form: the person's own bot, its token, and where it posts. */
const TelegramDialog = lazy(() => import('./telegram-dialog').then((module) => ({ default: module.TelegramDialog })));
/** Discord's box before a new Discord channel: the steps its page asks for, then Continue to that page. */
const DiscordDialog = lazy(() => import('./discord-dialog').then((module) => ({ default: module.DiscordDialog })));

/**
 * The one connect form of the app, in the frame of every screen. The banner, a post's pane and the Social
 * accounts screen open it (lib/connect-form.ts `openConnectForm`), and it opens over the place the person is
 * in: after a reconnect they are still on their post.
 */
export function ConnectDialogHost() {
  const asked = useConnectForm();
  // The frame is built again when another account signs in here: a form opened for the last one closes with it.
  useEffect(() => () => closeConnectForm(), []);
  if (!asked) return null;
  return (
    <Suspense fallback={null}>
      {asked.network === 'telegram' ? (
        <TelegramDialog key={asked.turn} asked={asked} />
      ) : asked.network === 'discord' ? (
        <DiscordDialog key={asked.turn} asked={asked} />
      ) : RULES[asked.network].signIn === 'network-page-by-address' ? (
        <AddressDialog key={asked.turn} asked={asked} />
      ) : (
        <ConnectDialog key={asked.turn} asked={asked} />
      )}
    </Suspense>
  );
}
