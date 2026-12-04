import type { Metadata } from 'next';
import { AssistantAllowScreen } from '@/components/assistant-allow';

export const metadata: Metadata = { title: 'Connect an AI assistant', robots: { index: false } };

/** The permission screen an AI assistant opens to connect (components/assistant-allow.tsx). */
export default function Page() {
  return <AssistantAllowScreen />;
}
