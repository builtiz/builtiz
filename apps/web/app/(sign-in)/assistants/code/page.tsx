import type { Metadata } from 'next';
import { AssistantCodeScreen } from '@/components/assistant-code';

export const metadata: Metadata = { title: 'Connect your terminal', robots: { index: false } };

/** Where a terminal's sign-in is allowed: `builtiz login` opens it (components/assistant-code.tsx). */
export default function Page() {
  return <AssistantCodeScreen />;
}
