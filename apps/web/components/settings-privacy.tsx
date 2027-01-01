'use client';

import type { AnalyticsSharing } from '@builtiz/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { SettingSwitch } from '@/components/setting-switch';
import { Button } from '@/components/ui/button';
import { readSharing, saveSharing, SHARING_HINT, SHARING_LABEL, sharingSavedLine } from '@/lib/analytics-sharing';
import { legalLinks } from '@/lib/legal-links';
import { theSession } from '@/lib/session-store';
import { OutLink } from './out-link';

const legal = legalLinks();

/**
 * Settings > Privacy: "Share how I use Builtiz". Shown only where this copy counts and can delete what it counted (a
 * self-hosted copy without PostHog shows nothing), and only once that is known, so it never appears and then goes.
 * A failed read shows a recovery action without guessing the setting or whether counting is available.
 * It is the last section, so nothing moves when it appears.
 */
export function SettingsPrivacy() {
  const [sharing, setSharing] = useState<AnalyticsSharing | null | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const reads = useRef(0);
  const load = useCallback(async () => {
    const mine = ++reads.current;
    setChecking(true);
    const answer = await readSharing();
    if (mine !== reads.current) return;
    setSharing(answer.kind === 'ok' ? answer.value : null);
    setChecking(false);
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
        <div className="flex flex-col gap-3">
          {sharing === null ? (
            <div className="flex flex-wrap items-center gap-2" role="status">
              <p className="text-body text-ink-secondary">Builtiz couldn’t check whether usage sharing is on.</p>
              <Button variant="outline" size="sm" disabled={checking} onClick={() => void load()}>
                {checking ? 'Checking…' : 'Try again'}
              </Button>
            </div>
          ) : (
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
          )}
          {legal ? (
            <p className="text-body text-muted-foreground">
              The{' '}
              <OutLink href={legal.privacy}>privacy policy</OutLink>{' '}
              lists what Builtiz counts and what it never sends.
            </p>
          ) : null}
        </div>
      </SectionBody>
    </Section>
  );
}
