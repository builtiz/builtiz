'use client';

import type { SignInNetwork } from '@builtiz/contracts';
import { Eye, EyeOff } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';
import { Notice } from '@/components/notice';
import { Section, SectionBody } from '@/components/section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NETWORK_NAMES, NetworkMark } from './network-marks';

/**
 * The sign-in screen. Networks first, then "or", then email and password:
 * the order on 9 of the 12 sign-in pages studied. It shows only what this copy
 * is set up for: a network with no keys, or "Forgot password?" on a copy that
 * sends no email, is not offered.
 */
export function SignInForm({
  networks,
  canCreateAccount,
  canResetPassword,
  problem,
}: {
  networks: SignInNetwork[];
  canCreateAccount: boolean;
  canResetPassword: boolean;
  problem?: string;
}) {
  const [shown, setShown] = useState(false);
  const email = useId();
  const password = useId();

  return (
    <Section>
      <SectionBody className="gap-4 py-6">
        <h1 className="text-title font-bold">Sign in to Builtiz</h1>
        {problem ? <Notice tone="not-posted">{problem}</Notice> : null}
        {networks.length > 0 ? (
          <>
            <div className="flex flex-col gap-2">
              {networks.map((network) => (
                <Button key={network} variant="secondary" size="lg" className="h-10 w-full justify-center gap-2.5 border-input bg-card hover:bg-secondary">
                  <NetworkMark network={network} />
                  Continue with {NETWORK_NAMES[network]}
                </Button>
              ))}
            </div>
            <p className="flex items-center gap-3 text-xs text-muted-foreground before:h-px before:flex-1 before:bg-input after:h-px after:flex-1 after:bg-input">
              or
            </p>
          </>
        ) : null}
        <form className="flex flex-col gap-3.5" noValidate>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={email} className="text-body font-semibold">
              Email
            </label>
            <Input id={email} name="email" type="email" autoComplete="username" inputMode="email" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between">
              <label htmlFor={password} className="text-body font-semibold">
                Password
              </label>
              {canResetPassword ? (
                <Link href="/forgot-password" className="text-body text-primary underline-offset-2 hover:underline">
                  Forgot password?
                </Link>
              ) : null}
            </div>
            <div className="relative">
              <Input id={password} name="password" type={shown ? 'text' : 'password'} autoComplete="current-password" required className="pr-10" />
              <button
                type="button"
                onClick={() => setShown(!shown)}
                aria-pressed={shown}
                aria-label={shown ? 'Hide password' : 'Show password'}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center rounded-lg text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
          </div>
          <Button type="submit" size="lg" className="mt-1 h-10 w-full font-semibold">
            Sign in
          </Button>
        </form>
        {canCreateAccount ? (
          <p className="text-center text-body text-ink-secondary">
            New to Builtiz?{' '}
            <Link href="/create-account" className="text-primary underline-offset-2 hover:underline">
              Create account
            </Link>
          </p>
        ) : null}
      </SectionBody>
    </Section>
  );
}
