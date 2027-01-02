import type { SignInOptions } from '@builtiz/contracts';
import { Children, createElement, isValidElement, useState, type ComponentProps, type SubmitEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CheckEmailScreen, CreateAccountScreen, ForgotPasswordScreen, SignInScreen } from '@/components/sign-in/screens';
import { networkSignInAddress } from './sign-in-api';
import { withNext } from './sign-up-place';

const screen = vi.hoisted(() => ({
  query: new URLSearchParams(),
  options: undefined as SignInOptions | null | undefined,
  setup: undefined as (() => void) | undefined,
  router: { replace: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => screen.router, useSearchParams: () => screen.query }));
// Server markup skips effects. Capture only the setup redirect, never the session check.
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return { ...react, useEffect: (effect: () => void, deps?: unknown[]) => {
    if (screen.options?.signUps === 'set_up' && deps?.includes(screen.options) && deps.includes(screen.router)) screen.setup = effect;
  } };
});
vi.mock('@/components/sign-in/pieces', async (original) => ({
  ...(await original<typeof import('@/components/sign-in/pieces')>()),
  useSignInOptions: () => screen.options,
}));

const allow = '/assistants/allow?client_id=example&scope=drafts+posts&state=a%2Bb%3D&sig=one%26two';
const app = 'https://app.builtiz.test';

const refusedUrl = withNext('/sign-in?error=network_email_unconfirmed', allow);
function render(component: typeof SignInScreen, url: string, signUps: SignInOptions['signUps'] | null = 'open', email = true) {
  screen.query = new URL(url, app).searchParams;
  screen.options = signUps === null ? null : { signUps, email, networks: ['github'] };
  return renderToStaticMarkup(createElement(component));
}

afterEach(() => {
  screen.setup = undefined;
  screen.router.replace.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('a signed-out visitor following an assistant link', () => {
  it('keeps the exact permission request through a refused provider email and the email signup screens', async () => {
    const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ url: 'https://provider.test/' }));
    vi.stubGlobal('fetch', fetch);
    await networkSignInAddress('github', allow);
    const request = JSON.parse(String(fetch.mock.calls[0]![1].body)) as { callbackURL: string; errorCallbackURL: string };
    expect(request.callbackURL).toBe(allow);
    const fallback = new URL(request.errorCallbackURL, app);
    expect(fallback.pathname).toBe('/sign-in');
    fallback.searchParams.set('error', 'network_email_unconfirmed');
    const html = render(SignInScreen, fallback.href);
    expect(html).toContain('Create your account with your email instead.');
    const create = '/create-account?next=' + encodeURIComponent(allow);
    const signIn = '/sign-in?next=' + encodeURIComponent(allow);
    expect(html).toContain(`href="${create}"`);
    expect(render(CreateAccountScreen, create)).toContain(`href="${signIn}"`);
    const check = render(CheckEmailScreen, withNext('/check-email?email=test%40example.test', allow));
    expect(check).toContain(`href="${create}"`);
    expect(check).toContain(`href="${signIn}"`);
  });

  it('only points to a hosted launch form while registration is confirmed closed', () => {
    vi.stubEnv('BUILTIZ_SITE_URL', 'https://builtiz.test');
    for (const status of ['open', 'closed', null] as const) {
      const html = render(SignInScreen, '/sign-in', status);
      expect(html.includes('href="https://builtiz.test/pricing#early-access"')).toBe(status === 'closed');
    }
    vi.stubEnv('BUILTIZ_SITE_URL', '');
    expect(render(CreateAccountScreen, '/create-account', 'closed')).not.toContain('Email me at launch');
  });

  it('points invited visitors to their email only where the launch page and email are available', () => {
    vi.stubEnv('BUILTIZ_SITE_URL', 'https://builtiz.test');
    const current = render(CreateAccountScreen, '/create-account', 'closed');
    expect(current).toContain('If you have an invitation, open the link in your email.');
    expect(current).not.toContain('Create your account');
    expect(current).toContain('href="https://builtiz.test/pricing#early-access"');
    expect(render(CreateAccountScreen, '/create-account', 'closed', false)).not.toContain('invitation');
    expect(render(CreateAccountScreen, '/create-account', null)).not.toContain('invitation');
    vi.stubEnv('BUILTIZ_SITE_URL', '');
    expect(render(CreateAccountScreen, '/create-account', 'closed')).not.toContain('invitation');
  });

  it('keeps the existing-account path available while signup is closed', () => {
    vi.stubEnv('BUILTIZ_SITE_URL', '');
    const back = '/sign-in?next=' + encodeURIComponent(allow);
    const html = render(CreateAccountScreen, withNext('/create-account', allow), 'closed');
    expect(html).toContain('Registration is closed.');
    expect(html).not.toContain('<form');
    expect(html).toContain(`href="${back}"`);
    const refused = render(SignInScreen, back + '&error=network_email_unconfirmed', 'closed');
    expect(refused).not.toContain('Create your account');
    expect(refused).toContain('no account was made.');
    expect(refused).toContain('If you already have an account, sign in with it.');
    expect(refused).not.toContain('href="/create-account');
  });

  it('updates after options arrive and gives the form error priority over a provider refusal', () => {
    // Re-render the same hooks during one server render. A fresh render per step would hide a stale initial error.
    screen.query = new URL(refusedUrl, app).searchParams;
    screen.options = undefined;
    expect(renderToStaticMarkup(createElement(SignInScreen))).not.toContain('Create your account');
    const submit = vi.fn();
    function Attempt() {
      const [loaded, setLoaded] = useState(false);
      const view = SignInScreen();
      if (!loaded) {
        screen.options = { signUps: 'open', email: true, networks: ['github'] };
        setLoaded(true);
      } else if (!submit.mock.calls.length) {
        const form = Children.toArray(view.props.children).find((child) => isValidElement<ComponentProps<'form'>>(child) && child.type === 'form');
        if (!isValidElement<ComponentProps<'form'>>(form)) throw new Error('Missing sign-in form');
        const words = Children.toArray(form.props.children).map((child) => isValidElement<{ children?: unknown }>(child) ? child.props.children : null);
        expect(words).toContainEqual(expect.stringContaining('Create your account with your email instead.'));
        // Node's FormData with no argument is an empty submission.
        form.props.onSubmit!({ preventDefault: () => submit() } as SubmitEvent<HTMLFormElement>);
      }
      return view;
    }
    const html = renderToStaticMarkup(createElement(Attempt));
    expect(submit).toHaveBeenCalledOnce();
    expect(html).toContain('Enter your email and your password.');
    expect(html).not.toContain('Create your account with your email instead.');
  });

  it('routes a new installation to setup with the original permission request', () => {
    const html = render(SignInScreen, refusedUrl, 'set_up', false);
    expect(html).not.toContain('Create your account');
    expect(html).not.toContain('href="/create-account');
    expect(screen.setup).toBeTypeOf('function');
    screen.setup!();
    expect(screen.router.replace).toHaveBeenCalledWith(withNext('/set-up', allow));
  });

  it('offers no signup when the options cannot be loaded', () => {
    const html = render(SignInScreen, refusedUrl, null);
    expect(html).not.toContain('Create your account');
    expect(html).not.toContain('href="/create-account');
    expect(html).not.toContain('Forgot password?');
  });

  it('keeps email and password signup without SMTP, but never points to a missing reset link', () => {
    const open = render(SignInScreen, refusedUrl, 'open', false);
    expect(open).toContain('Create your account with your email instead.');
    expect(open).toContain(`href="${withNext('/create-account', allow)}"`);
    expect(render(CreateAccountScreen, withNext('/create-account', allow), 'open', false)).toContain('autoComplete="new-password"');
    const linked = render(SignInScreen, '/sign-in?error=account_not_linked', 'closed', false);
    expect(linked).toContain('Sign in with its password');
    expect(linked).not.toContain('Forgot password?');
    expect(linked).not.toContain('href="/forgot-password');
  });

  it('keeps the permission request when someone goes back from password recovery', () => {
    const from = withNext('/sign-in', allow);
    const recovery = withNext('/forgot-password', allow);
    expect(render(SignInScreen, from, 'closed')).toContain(`href="${recovery}"`);
    for (const email of [true, false]) {
      expect(render(ForgotPasswordScreen, recovery, 'closed', email)).toContain(`href="${from}"`);
    }
  });

  it('drops unrelated query values and keeps the default back link without a valid destination', () => {
    for (const query of ['', '?next=%2Fsign-in', '?next=https%3A%2F%2Fexample.test', '?token=unused']) {
      expect(render(SignInScreen, '/sign-in' + query)).toContain('href="/forgot-password"');
      expect(render(ForgotPasswordScreen, '/forgot-password' + query)).toContain('href="/sign-in"');
    }
  });
});
