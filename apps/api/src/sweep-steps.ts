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
 * Runs what the worker does every 5 minutes after the sweep for stuck posts (renewals, clean-ups, billing, files,
 * reminders), each step guarded: one that throws is logged and handed to `report`, and every later step still runs.
 * The steps are recorded as run only when each of them finished, so a step that keeps failing shows in the status
 * check instead of stopping the rest unseen (15 Dec). Answers the names of the steps that failed.
 */
export async function runSweepSteps(db: Database, steps: readonly SweepStep[], report: (step: SweepStep, error: unknown) => void): Promise<string[]> {
  const failed: string[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      failed.push(step.name);
      console.error(`[worker] sweep step "${step.name}" failed: ${logText(error).slice(0, 300)}`);
      report(step, error);
    }
  }
  if (failed.length === 0) await recordRun(db, SWEEP_STEPS_JOB, SWEEP_SECONDS);
  return failed;
}
