import { logText, type Database } from '@builtiz/db';
import { recordRun, SWEEP_SECONDS } from './job-runs.js';

/** The record in `job_runs` of the last sweep whose every step finished. The status check reads it (status.ts). */
export const SWEEP_STEPS_JOB = 'sweep-steps';

export interface SweepStep {
  /** A few plain words: they go to the log and name the step in an error report. */
  name: string;
  /** The error reports' route when the step fails, where it has one of its own (billing, media). */
  route?: string;
  run: () => Promise<void>;
}

/**
 * How long a sweep goes on starting steps, counted from its own start: under the queue's ceiling for one sweep
 * (`SWEEP_EXPIRE_SECONDS`, 240), past which the queue calls the sweep lost and may hand the next one to another
 * worker while this one still runs. A step already running is not cut short; the ones not started wait 5 minutes.
 */
export const SWEEP_STEPS_SECONDS = 200;

/**
 * Runs what the worker does every 5 minutes after the sweep for stuck posts (renewals, clean-ups, billing, files,
 * reminders), each step guarded: one that throws is logged and handed to `report`, and every later step still runs.
 * Once the time in `limit` is up, no further step is started. The steps are recorded as run only when each of them
 * finished, so a step that keeps failing, or a sweep that never gets to its end, shows in the status check instead
 * of going unseen (15 Dec). Answers the names of the steps that failed and of those not started.
 */
export async function runSweepSteps(
  db: Database,
  steps: readonly SweepStep[],
  report: (step: SweepStep, error: unknown) => void,
  limit?: { /** The moment, on `now`'s clock, after which no step is started. */ until: number; now: () => number },
): Promise<{ failed: string[]; notStarted: string[] }> {
  const failed: string[] = [];
  const notStarted: string[] = [];
  for (const step of steps) {
    if (limit && limit.now() >= limit.until) {
      notStarted.push(step.name);
      continue;
    }
    try {
      await step.run();
    } catch (error) {
      failed.push(step.name);
      console.error(`[worker] sweep step "${step.name}" failed: ${logText(error).slice(0, 300)}`);
      report(step, error);
    }
  }
  if (notStarted.length > 0) console.error(`[worker] the sweep ran out of time; steps left for the next one: ${notStarted.join(', ')}`);
  if (failed.length === 0 && notStarted.length === 0) await recordRun(db, SWEEP_STEPS_JOB, SWEEP_SECONDS);
  return { failed, notStarted };
}
