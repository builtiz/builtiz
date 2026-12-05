'use client';

import type { AnalyticsSharing } from '@builtiz/contracts';
import { useCallback, useEffect, useState } from 'react';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { SettingSwitch } from '@/components/setting-switch';
import { Button } from '@/components/ui/button';
import { readSharing, saveSharing, SHARING_HINT, SHARING_LABEL, sharingSavedLine } from '@/lib/analytics-sharing';
import { legalLinks } from '@/lib/legal-links';
import { theSession } from '@/lib/session-store';
import { CardMessage } from './sign-in/pieces';

const legal = legalLinks();

/**
 * Settings > Privacy: "Share how I use Builtiz". Shown only where this copy counts at all (a self-hosted copy without
 * a PostHog key shows nothing), and only once that is known, so it never appears and then goes.
 */
export function SettingsPrivacy() {
  const [sharing, setSharing] = useState<AnalyticsSharing | null | undefined>(undefined);
  const load = useCallback(async () => {
    const answer = await readSharing();
    setSharing(answer.kind === 'ok' ? answer.value : answer.kind === 'signed_out' ? undefined : null);
  }, []);
  useEffect(() => void load(), [load]);
  useEffect(() => theSession().onSignedInAgain(() => void load()), [load]);

  if (sharing === undefined || (sharing && !sharing.available)) return null;
  return (
    <Section className="w-full max-w-column" aria-labelledby="privacy">
      <div id="privacy">
        <SectionHeader title="Privacy" />
      </div>
      <SectionBody>
        {sharing === null ? (
          <CardMessage tone="problem">
            Builtiz couldn't load this setting. Nothing was changed.{' '}
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Try again
            </Button>
          </CardMessage>
        ) : (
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
                What is counted, and what is never sent, is in the{' '}
                <a href={legal.privacy} target="_blank" rel="noopener" className="underline underline-offset-2">
                  privacy policy
                </a>
                .
              </p>
            ) : null}
          </div>
        )}
      </SectionBody>
    </Section>
  );
}
