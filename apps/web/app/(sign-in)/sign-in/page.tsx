import type { Metadata } from 'next';
import { SignInForm } from '@/components/sign-in/sign-in-form';

export const metadata: Metadata = { title: 'Sign in' };

// A first look only: every network shown, nothing wired yet.
export default function SignInPage() {
  return <SignInForm networks={['google', 'github', 'microsoft', 'twitter', 'linkedin']} canCreateAccount canResetPassword />;
}
