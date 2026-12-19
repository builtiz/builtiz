import type { Metadata } from 'next';
import { TopBar } from '@/components/top-bar';
import { SupportForm } from '@/components/support-form';

export const metadata: Metadata = { title: 'Help and feedback' };

export const dynamic = 'force-dynamic';

export default function SupportPage() {
  return <><TopBar title="Help and feedback" /><SupportForm inApp={process.env.SUPPORT_IN_APP === 'on'} /></>;
}
