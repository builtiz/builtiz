import type { Metadata } from 'next';
import { SettingsSecurity } from '@/components/settings-security';
import { TopBar } from '@/components/top-bar';

export const metadata: Metadata = { title: 'Settings' };

export default function SettingsPage() {
  return (
    <>
      <TopBar title="Settings" />
      <SettingsSecurity />
    </>
  );
}
