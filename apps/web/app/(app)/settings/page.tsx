import type { Metadata } from 'next';
import { connection } from 'next/server';
import { SettingsAssistants } from '@/components/settings-assistants';
import { SettingsPrivacy } from '@/components/settings-privacy';
import { SettingsSecurity } from '@/components/settings-security';
import { SettingsTimeZone } from '@/components/settings-time-zone';
import { TopBar } from '@/components/top-bar';
import { pickerChoices } from '@/lib/site-assistants';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  // Drawn for each visit, so the assistants offered are the ones tested within 90 days of today by the server's clock
  // in UTC. Only those reach the browser; the list itself stays on the server.
  await connection();
  const choices = pickerChoices(new Date());
  return (
    <>
      <TopBar title="Settings" illustration="settings" />
      <SettingsTimeZone />
      <SettingsAssistants choices={choices} />
      <SettingsSecurity />
      <SettingsPrivacy />
    </>
  );
}
