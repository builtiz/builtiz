import { useId, type Ref } from 'react';
import { Button } from './ui/button';
import { NativeSelect } from './ui/native-select';
import { offsetWords, timeWords, type LocalTime, type ScheduleTimeChoice } from '../lib/schedule-times';

export function ScheduleClockChoice({ clock, local, zone, disabled, onPick, occurrenceRef, correctionRef }: {
  clock: ScheduleTimeChoice;
  local: LocalTime;
  zone: string;
  disabled: boolean;
  onPick: (local: LocalTime) => void;
  occurrenceRef: Ref<HTMLSelectElement>;
  correctionRef: Ref<HTMLButtonElement>;
}) {
  const id = useId();
  if (clock.correction) {
    const correction = clock.correction;
    return (
      <Button ref={correctionRef} type="button" variant="secondary" className="h-auto min-h-11 whitespace-normal py-2" disabled={disabled} onClick={() => onPick(correction.fields)}>
        {correction.label}
      </Button>
    );
  }
  if (!clock.occurrences.length) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold">Which occurrence?</label>
      <NativeSelect ref={occurrenceRef} id={id} required disabled={disabled} value={clock.at ?? ''} onChange={(event) => onPick({ ...local, occurrence: Number(event.target.value) })}>
        <option value="" disabled>Choose an occurrence</option>
        {clock.occurrences.map((at, index) => (
          <option key={at} value={at}>{timeWords(at, zone)} ({offsetWords(zone, at)}, {index === 0 ? 'first' : 'second'})</option>
        ))}
      </NativeSelect>
    </div>
  );
}
