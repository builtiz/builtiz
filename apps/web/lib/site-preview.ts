import type { Network } from '@builtiz/connectors/rules';
import { DEMO_BOX_START, DEMO_TEXT_MAX, demoBox, isSampleText, type DemoBox, type DemoMoment, type DemoVersions } from './site-demo';
import { canPreviewSchedule, changeVersion } from './site-demo-schedule';

type Transfer = { first: Network; second: Network; text: string; versions: Partial<Record<Network, string>>; basedOn?: Partial<Record<Network, string>> };
type Preview = { draft: DemoBox; time: string; pair: readonly [Network, Network]; scheduling: boolean };

// Only the current document. A reload or opening the link in a different tab starts clean.
// Never put the draft in the URL, browser history, analytics or persistent storage.
let preview: Preview | undefined;
let transfer: Transfer | undefined;

export function transferPreview(value: Transfer) {
  transfer = value;
}
export function rememberPreview(value: Preview) {
  preview = value;
}
export function clearPreview() {
  preview = transfer = undefined;
}
export function readPreview() {
  return preview;
}

export function takeTransfer() {
  const input = transfer;
  transfer = undefined;
  if (!input) return;
  const { first, second, text } = input;
  const pair = [first, second] as const;
  if (first === second || !canPreviewSchedule(pair) || text.length > DEMO_TEXT_MAX) return;
  let versions: DemoVersions = {};
  for (const network of pair) {
    const words = input.versions[network] ?? text;
    if (words.length > DEMO_TEXT_MAX) return;
    // An exact match to a demo brief must never silently substitute prewritten sample copy.
    const basedOn = input.basedOn?.[network] ?? text;
    if (words !== text || isSampleText(text) || basedOn !== text) versions = changeVersion(versions, network, words, '', basedOn);
  }
  // Preserve earlier work under the existing “Put my words back” control.
  const previous = preview ? demoBox({ ...preview.draft, pair: preview.pair }, { type: 'putSampleBack' }) : DEMO_BOX_START;
  return { ...previous, text, versions, pair };
}

export function estimateLink(first: Network, second: Network) {
  return '/pricing?first=' + first + '&second=' + second + '#plan-fit';
}

/** Opening a prewritten schedule must show exactly what the visitor just saw.
 * Keep edited sample versions recoverable under “Put my words back”. */
export function beginExample(moment: DemoMoment, prior?: Preview): DemoBox {
  if (!prior) return demoBox(DEMO_BOX_START, { type: 'moment', moment });
  const { draft, pair } = prior;
  const next = demoBox({ ...draft, pair }, { type: 'moment', moment });
  if (!Object.keys(next.versions).length) return next;
  const restored = { origin: moment.id, pair: draft.moment === moment.id ? pair : moment.pair, text: moment.text, versions: next.versions };
  return { ...next, versions: {}, kept: [...next.kept, restored] };
}

export function hasPreviewWork() {
  const draft = preview?.draft;
  return Boolean(draft && (!isSampleText(draft.text) || Object.keys(draft.versions).length || draft.kept.length ||
    Object.values(draft.sampleVersions).some(versions => Object.keys(versions).length)));
}
