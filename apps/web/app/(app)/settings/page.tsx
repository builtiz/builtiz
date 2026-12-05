import type { Metadata } from 'next';
import { SettingsAssistants } from '@/components/settings-assistants';
import { SettingsPrivacy } from '@/components/settings-privacy';
import { SettingsSecurity } from '@/components/settings-security';
import { SettingsTimeZone } from '@/components/settings-time-zone';
import { TopBar } from '@/components/top-bar';

export const metadata: Metadata = { title: 'Settings' };

export default function SettingsPage() {
  return (
    <>
      <TopBar title="Settings" />
      <SettingsTimeZone />
      <SettingsSecurity />
      <SettingsAssistants />
      <SettingsPrivacy />
    </>
  );
}
