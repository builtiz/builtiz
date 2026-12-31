import type { DemoMoment } from './site-demo';

/** Identity follows the selected scenario, never the text the visitor happens to enter. */
export function demoChannel(moment: DemoMoment['id']) {
  if (moment === 'workshop') return '#mentors';
  if (moment === 'launch' || moment === 'fix' || moment === 'milestone') return '#releases';
  return '#crew · City Walks';
}
