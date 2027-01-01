'use client';

import { SIGN_IN_NETWORKS, type Device, type SignInNetwork } from '@builtiz/contracts';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { say } from '../lib/toasts';
import { EmptyState } from '@/components/empty-state';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useTimeZone } from '@/lib/time-zone';
import { theSession, useSession } from '@/lib/session-store';
import { changePassword, connectNetworkAddress, fetchDevices, fetchSignInMethods, setFirstPassword, signOutDevice, signOutEverywhereElse } from '@/lib/sign-in-api';
import type { Outcome } from '@/lib/sign-in-api';
import { problemOf, UNREACHABLE } from '@/lib/sign-in-words';
import { NETWORK_NAMES, NetworkMark } from './sign-in/network-marks';
import { CardMessage, Field, PasswordInput, useSignInOptions } from './sign-in/pieces';

const PASSWORD_MIN = 10;
const PASSWORD_MAX = 128;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a device was last used, as exactly as it is known: a sign-in is marked as used once a day. Nothing when the
 * sign-in itself is that recent, so the line never seems to disagree with itself.
 */
function lastUsed(signedInAt: string, usedAt: string): string {
  if (Date.now() - new Date(signedInAt).getTime() < 2 * DAY_MS) return '';
  const days = Math.floor((Date.now() - new Date(usedAt).getTime()) / DAY_MS);
  return days < 2 ? ' Used in the last 2 days.' : ` Last used about ${days} days ago.`;
}

/** Settings, Security: the password, the signed-in devices, and the ways to sign in. One column, one section each. */
export function SettingsSecurity() {
  const { me, status } = useSession();
  const options = useSignInOptions();
  const [methods, setMethods] = useState<string[] | null | undefined>(undefined);
  const [devices, setDevices] = useState<Device[] | null | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const reads = useRef(0);

  const load = useCallback(async () => {
    const mine = ++reads.current;
    setChecking(true);
    const [m, d] = await Promise.all([fetchSignInMethods(), fetchDevices()]);
    if (mine !== reads.current) return;
    setMethods(m);
    setDevices(d);
    setChecking(false);
  }, []);
  useEffect(() => void load(), [load]);
  // A sign-in that ended while this page was open: after signing in again, everything here is read again.
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);
  // Adding another account to sign in with can come back unfinished. The address says so.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('error')) say('Adding a way to sign in was not finished. Try again.', { tone: 'failed' });
  }, []);

  if (methods === null && devices === null) {
    return (
      <Section className="w-full max-w-column">
        <EmptyState
          role="alert"
          title="Builtiz did not answer"
          action={
            <Button size="lg" variant="secondary" disabled={checking} onClick={() => void load()}>
              {checking ? 'Checking…' : 'Try again'}
            </Button>
          }
        >
          Nothing was changed. Try again in 1 minute.
        </EmptyState>
      </Section>
    );
  }
  return (
    <div className="flex w-full max-w-column flex-col gap-3">
      <PasswordSection hasPassword={methods === null ? null : methods?.includes('credential')} onChanged={load} checking={checking} />
      <DevicesSection devices={status === 'ended' && devices === null ? undefined : devices} onChanged={load} checking={checking} />
      <MethodsSection email={me?.user.email ?? ''} methods={methods} offered={options?.networks ?? []} retry={load} checking={checking} />
    </div>
  );
}

function PasswordSection({ hasPassword, onChanged, checking }: { hasPassword: boolean | null | undefined; onChanged: () => Promise<void>; checking: boolean }) {
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const current = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const next = String(data.get('new') ?? '');
    if (next.length < PASSWORD_MIN) return setProblem('A password needs at least 10 characters.');
    if (next.length > PASSWORD_MAX) return setProblem('A password can have at most 128 characters.');
    if (waiting) return;
    setWaiting(true);
    setProblem(null);
    const outcome = hasPassword ? await changePassword(String(data.get('current') ?? ''), next) : await setFirstPassword(next);
    setWaiting(false);
    if (outcome.kind !== 'ok') {
      setProblem(problemOf(outcome, hasPassword ? 'That is not your current password. Nothing was changed.' : 'Sign in again, then set a password. Nothing was changed.'));
      // The keyboard's place goes back to the field to correct.
      if (outcome.kind === 'wrong' || outcome.kind === 'refused') {
        if (current.current) current.current.value = '';
      }
      current.current?.focus();
      return;
    }
    form.reset();
    say('Password saved. Your other devices are signed out.', { tone: 'worked' });
    await onChanged();
  };

  return (
    <Section>
      <SectionHeader title="Password" />
      <SectionBody>
        {hasPassword === undefined ? (
          <div aria-hidden="true" className="flex max-w-card flex-col gap-3.5">
            {[0, 1].map((field) => (
              <div key={field} className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-10 w-full" />
              </div>
            ))}
            <Skeleton className="h-9 w-36" />
          </div>
        ) : hasPassword === null ? (
          <ReadFailed what="whether you have a password" retry={onChanged} checking={checking} />
        ) : (
          <form className="flex max-w-card flex-col gap-3.5" noValidate onSubmit={(event) => void submit(event)}>
            {hasPassword ? (
              <Field label="Current password">{(field) => <PasswordInput {...field} ref={current} name="current" autoComplete="current-password" required />}</Field>
            ) : (
              <p className="text-body text-ink-secondary">You sign in with another account, such as Google. Set a password to sign in with your email too.</p>
            )}
            <Field label="New password" hint="At least 10 characters. Saving it signs out your other devices.">
              {(field) => <PasswordInput {...field} name="new" autoComplete="new-password" minLength={PASSWORD_MIN} required />}
            </Field>
            {problem ? <CardMessage tone="problem">{problem}</CardMessage> : null}
            <div>
              <Button type="submit" variant="secondary" size="lg" aria-disabled={waiting || undefined}>
                {waiting ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
              </Button>
            </div>
          </form>
        )}
      </SectionBody>
    </Section>
  );
}

function DevicesSection({ devices, onChanged, checking }: { devices: Device[] | null | undefined; onChanged: () => Promise<void>; checking: boolean }) {
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const { shown: zone } = useTimeZone();
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  });
  const deviceTime = (device: Device) => {
    const instant = Date.parse(device.signedInAt);
    return Number.isFinite(instant) ? clock.format(instant) : 'at an unknown time';
  };
  const others = devices?.filter((device) => !device.current).length ?? 0;

  const act = async (run: () => Promise<Outcome>, done: string) => {
    setBusy(true);
    const outcome = await run();
    setBusy(false);
    // A device that is no longer in the list was signed out already: the list is read again either way.
    const problem = problemOf(outcome, 'That device was already signed out.');
    say(problem ?? done, { tone: problem ? 'failed' : 'worked' });
    await onChanged();
    // The pressed button is gone: the keyboard's place moves to the list, not to the top of the page.
    list.current?.focus();
  };

  return (
    <Section>
      <SectionHeader title="Signed-in devices">
        {others > 0 ? (
          <Button variant="secondary" disabled={busy} onClick={() => void act(signOutEverywhereElse, 'Your other devices are signed out.')}>
            Sign out everywhere else
          </Button>
        ) : null}
      </SectionHeader>
      <SectionBody className="gap-0 py-2">
        {devices === undefined ? <Skeleton className="my-2 h-10 w-full" /> : null}
        {devices === null ? <ReadFailed what="your signed-in devices" retry={onChanged} checking={checking} /> : null}
        <ul ref={list} tabIndex={-1} aria-label="Signed-in devices" className="rounded-lg">
          {devices?.map((device) => (
            <li key={device.id} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2 last:border-b-0">
              <div className="min-w-0 flex-1 text-body [overflow-wrap:anywhere]">
                <p className="font-semibold">{device.browser} on {device.system}</p>
                <p className="text-xs text-muted-foreground">
                  Signed in <time dateTime={device.signedInAt}>{deviceTime(device)}</time>.{lastUsed(device.signedInAt, device.lastUsedAt)}
                </p>
              </div>
              {device.current ? (
                <Badge variant="secondary">This device</Badge>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  aria-label={`Sign out ${device.browser} on ${device.system}, signed in ${deviceTime(device)}`}
                  onClick={() => void act(() => signOutDevice(device.id), 'That device is signed out.')}
                >
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      </SectionBody>
    </Section>
  );
}

function MethodsSection({ email, methods, offered, retry, checking }: { email: string; methods: string[] | null | undefined; offered: SignInNetwork[]; retry: () => Promise<void>; checking: boolean }) {
  const [going, setGoing] = useState(false);
  const connect = async (network: SignInNetwork) => {
    setGoing(true);
    const address = await connectNetworkAddress(network);
    if (address) window.location.assign(address);
    else {
      setGoing(false);
      say(UNREACHABLE, { tone: 'failed' });
    }
  };
  // An account this copy is not set up for is shown only when the person already signs in with it.
  const networks = SIGN_IN_NETWORKS.filter((network) => offered.includes(network) || methods?.includes(network));

  return (
    <Section>
      <SectionHeader title="Sign-in methods" />
      <SectionBody className="gap-0 py-2">
        {methods === undefined ? <Skeleton className="my-2 h-10 w-full" /> : null}
        {methods === null ? <ReadFailed what="your sign-in methods" retry={retry} checking={checking} /> : null}
        {methods ? (
          <ul>
            <li className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2 last:border-b-0">
              <span className="text-body break-all">Email and password: {email}</span>
              {methods.includes('credential') ? <Badge variant="secondary">On</Badge> : <span className="text-body text-muted-foreground">No password yet</span>}
            </li>
            {networks.map((network) => (
              <li key={network} className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b py-2 last:border-b-0">
                <span className="flex items-center gap-2.5 text-body">
                  <NetworkMark network={network} />
                  {NETWORK_NAMES[network]}
                </span>
                {/* "Connect" is the word for an account Builtiz posts to. Here it is only a way to sign in. */}
                {methods.includes(network) ? (
                  <Badge variant="secondary">On</Badge>
                ) : (
                  <Button variant="secondary" size="sm" disabled={going} aria-label={`Use ${NETWORK_NAMES[network]} to sign in`} onClick={() => void connect(network)}>
                    Use to sign in
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : null}
      </SectionBody>
    </Section>
  );
}

function ReadFailed({ what, retry, checking }: { what: string; retry: () => Promise<void>; checking: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 py-2" role="status">
      <p className="text-body text-ink-secondary">Builtiz couldn’t load {what}.</p>
      <Button variant="outline" size="sm" disabled={checking} onClick={() => void retry()}>
        {checking ? 'Checking…' : 'Try again'}
      </Button>
    </div>
  );
}
