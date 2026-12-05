'use client';

import type { AnalyticsSharing } from '@builtiz/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { SettingSwitch } from '@/components/setting-switch';
import { readSharing, saveSharing, SHARING_HINT, SHARING_LABEL, sharingSavedLine } from '@/lib/analytics-sharing';
import { legalLinks } from '@/lib/legal-links';
import { theSession } from '@/lib/session-store';

const legal = legalLinks();

/**
 * Settings > Privacy: "Share how I use Builtiz". Shown only where this copy counts and can delete what it counted (a
 * self-hosted copy without PostHog shows nothing), and only once that is known, so it never appears and then goes.
 * Like the assistant emails switch, nothing shows when the setting can't be read: where it would show is not known.
 * It is the last section, so nothing moves when it appears.
 */
export function SettingsPrivacy() {
  const [sharing, setSharing] = useState<AnalyticsSharing | null>(null);
  const load = useCallback(async () => {
    const answer = await readSharing();
    setSharing(answer.kind === 'ok' ? answer.value : null);
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);

  if (!sharing?.available) return null;
  return (
    <Section className="w-full max-w-column" aria-labelledby="privacy">
      <div id="privacy">
        <SectionHeader title="Privacy" />
      </div>
      <SectionBody>
        <div className="flex flex-col gap-3">
          <SettingSwitch
            id="sharing-switch"
            label={SHARING_LABEL}
            hint={SHARING_HINT}
            on={sharing.on}
            save={saveSharing}
            onOf={(value) => value.on}
            savedLine={sharingSavedLine}
            onSaved={(on) => setSharing({ ...sharing, on })}
          />
          {legal ? (
            <p className="text-body text-muted-foreground">
              The{' '}
              <a href={legal.privacy} target="_blank" rel="noopener" className="underline underline-offset-2">
                privacy policy
              </a>{' '}
              lists what Builtiz counts and what it never sends.
            </p>
          ) : null}
        </div>
      </SectionBody>
    </Section>
  );
}
