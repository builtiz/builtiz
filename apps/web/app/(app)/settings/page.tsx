import type { Metadata } from 'next';
import Link from 'next/link';
import { connection } from 'next/server';
import { SettingsAssistants } from '@/components/settings-assistants';
import { SettingsPrivacy } from '@/components/settings-privacy';
import { SettingsSecurity } from '@/components/settings-security';
import { SettingsTimeZone } from '@/components/settings-time-zone';
import { Button } from '@/components/ui/button';
import { sandboxClientToken, sandboxPortalUrl } from '@/lib/plan-checkout';
import { TopBar } from '@/components/top-bar';
import { pickerChoices } from '@/lib/site-assistants';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  // Drawn for each visit, so the assistants offered are the ones tested within 90 days of today by the server's clock
  // in UTC. Only those reach the browser; the list itself stays on the server.
  await connection();
  const choices = pickerChoices(new Date());
  const showBilling = sandboxClientToken(process.env.PADDLE_SANDBOX_CLIENT_TOKEN) || sandboxPortalUrl(process.env.PADDLE_SANDBOX_PORTAL_URL);
  return (
    <>
      <TopBar title="Settings" illustration="settings">
        {showBilling ? (
          <Button asChild variant="secondary"><Link href="/settings/plan">Plan & billing</Link></Button>
        ) : null}
      </TopBar>
      <SettingsTimeZone />
      <SettingsAssistants choices={choices} />
      <SettingsSecurity />
      <SettingsPrivacy />
    </>
  );
}
