'use client';

import { useId, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { sentenceOf } from '@/lib/posts-api';
import { zoneLabel, zoneSentence } from '@/lib/schedule-times';
import { saveZone, useTimeZone } from '@/lib/time-zone';

/** Every zone this browser knows, by city, with the account's own first if the list lacks it. */
function zonesWith(current: string): string[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  const all = known.includes(current) ? known : [current, ...known];
  return [...all].sort((a, b) => zoneLabel(a).localeCompare(zoneLabel(b)));
}

/** Settings, Time zone: the zone every time in Builtiz is shown in, and posts are scheduled in. */
export function SettingsTimeZone() {
  const zone = useTimeZone();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fieldId = useId();
  const hintId = useId();
  const zones = useMemo(() => zonesWith(zone.shown), [zone.shown]);

  const change = async (next: string) => {
    if (saving || next === zone.shown) return;
    setProblem(null);
    setSaving(true);
    try {
      await saveZone(next, zone.account);
      toast('Time zone saved.');
    } catch (failure) {
      setProblem(sentenceOf(failure, "Builtiz couldn't save your time zone. Nothing was changed. Try again."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Section className="mx-auto w-full max-w-column">
      <SectionHeader title="Time zone" />
      <SectionBody>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className="font-semibold">
            Time zone
          </label>
          <select
            id={fieldId}
            value={zone.shown}
            aria-describedby={hintId}
            aria-busy={saving}
            onChange={(event) => void change(event.target.value)}
            className="h-9 w-full max-w-card rounded-lg border border-input-edge bg-card px-2.5 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            {zones.map((name) => (
              <option key={name} value={name}>
                {zoneLabel(name)}
              </option>
            ))}
          </select>
          <p id={hintId} className="text-ink-secondary">
            {zone.saved ? zoneSentence(zone.saved) : 'Builtiz uses the time zone of this browser until you schedule your first post.'} Scheduled posts keep the moment you chose.
          </p>
        </div>
        {problem ? (
          <p role="alert" className="text-not-posted-foreground">
            {problem}
          </p>
        ) : null}
      </SectionBody>
    </Section>
  );
}
