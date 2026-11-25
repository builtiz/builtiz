'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { say } from '../lib/toasts';
import { Section, SectionBody, SectionHeader } from '@/components/section';
import { NativeSelect } from '@/components/ui/native-select';
import { sentenceOf } from '@/lib/posts-api';
import { offsetWords, zoneLabel, zoneSentence } from '@/lib/schedule-times';
import { saveZone, useTimeZone } from '@/lib/time-zone';

/** A choice waits this long for the next one before it is saved, so moving through the list by arrow keys saves once. */
const SAVE_AFTER_MS = 800;

/** Every zone this browser knows, with the account's own first if the list lacks it, from the furthest west, then by city. */
function zonesWith(current: string, now: number): { name: string; label: string }[] {
  const known = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  const all = known.includes(current) ? known : [current, ...known];
  return all
    .map((name) => {
      const offset = offsetWords(name, now);
      return { name, offset, label: `${offset} · ${zoneLabel(name)}` };
    })
    .sort((a, b) => minutesOf(a.offset) - minutesOf(b.offset) || a.label.localeCompare(b.label))
    .map(({ name, label }) => ({ name, label }));
}

function minutesOf(offset: string): number {
  const match = /([+−])(\d{2}):(\d{2})/.exec(offset);
  if (!match) return 0;
  const size = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === '−' ? -size : size;
}

/** Settings, Time zone: the zone every time in Builtiz is shown in, and posts are scheduled in. */
export function SettingsTimeZone() {
  const zone = useTimeZone();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  /** The zone chosen in the list, before it is saved. */
  const [chosen, setChosen] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fieldId = useId();
  const hintId = useId();
  const zones = useMemo(() => zonesWith(zone.shown, Date.now()), [zone.shown]);

  const save = async (next: string) => {
    clearTimeout(timer.current);
    if (saving || next === zone.shown) return setChosen(null);
    setProblem(null);
    setSaving(true);
    try {
      await saveZone(next, zone.account);
      say(`Time zone saved. ${zoneSentence(next)}`, { tone: 'worked' });
    } catch (failure) {
      setProblem(sentenceOf(failure, "Builtiz couldn't save your time zone. Nothing was changed. Try again."));
    } finally {
      setSaving(false);
      setChosen(null);
    }
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <Section className="w-full max-w-column">
      <SectionHeader title="Time zone" />
      <SectionBody>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={fieldId} className="font-semibold">
            Your time zone
          </label>
          <NativeSelect
            id={fieldId}
            className="max-w-card"
            value={chosen ?? zone.shown}
            aria-describedby={hintId}
            onChange={(event) => {
              const next = event.target.value;
              setChosen(next);
              clearTimeout(timer.current);
              timer.current = setTimeout(() => void save(next), SAVE_AFTER_MS);
            }}
            onBlur={() => {
              if (chosen) void save(chosen);
            }}
          >
            {zones.map(({ name, label }) => (
              <option key={name} value={name}>
                {label}
              </option>
            ))}
          </NativeSelect>
          {/* Seen while it saves; the toast says when it is saved. */}
          {saving ? <span className="text-xs text-ink-secondary">Saving…</span> : null}
          <p id={hintId} className="text-ink-secondary">
            {zone.saved ? zoneSentence(zone.saved) : 'Builtiz uses the time zone of this browser until you schedule your first post.'} Changing it does not move your posts. Each post keeps its moment, shown in the new time zone.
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
