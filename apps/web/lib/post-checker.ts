import { countText, RULES, type Network } from '@builtiz/connectors/rules';
import { countNoteOf, LINKEDIN_FOLD } from './network-words';

/** Text checks use the same counting rules as the Builtiz composer. They use the standard text-only limits. */
export const CHECK_NETWORKS = ['bluesky', 'mastodon', 'discord', 'linkedin', 'telegram', 'x'] as const satisfies readonly Network[];
export type CheckNetwork = (typeof CHECK_NETWORKS)[number];

export function isCheckNetwork(network: string): network is CheckNetwork {
  return (CHECK_NETWORKS as readonly string[]).includes(network);
}

export type CheckState = {
  source: string;
  selected: readonly [CheckNetwork, CheckNetwork];
  edits: Partial<Record<CheckNetwork, string>>;
  restored: Partial<Record<CheckNetwork, string>>;
};

export const EMPTY_CHECK: CheckState = {
  source: '',
  selected: ['bluesky', 'linkedin'],
  edits: {},
  restored: {},
};

export const hasCheckWork = (state: CheckState): boolean =>
  state.source !== '' || Object.keys(state.edits).length > 0 || Object.keys(state.restored).length > 0;

export function versionText(state: CheckState, network: CheckNetwork): string {
  return state.edits[network] ?? state.source;
}

/** Editing one version leaves every other version alone, including those hidden by the network picker. */
export function editVersion(state: CheckState, network: CheckNetwork, text: string): CheckState {
  return { ...state, edits: { ...state.edits, [network]: text }, restored: { ...state.restored, [network]: undefined } };
}

export function restoreVersion(state: CheckState, network: CheckNetwork): CheckState {
  if (state.edits[network] === undefined) return state;
  const edits = { ...state.edits };
  delete edits[network];
  return { ...state, edits, restored: { ...state.restored, [network]: state.edits[network] } };
}

export function undoRestore(state: CheckState, network: CheckNetwork): CheckState {
  const previous = state.restored[network];
  return previous === undefined ? state : editVersion(state, network, previous);
}

/** A duplicate selection is refused because each panel represents a different network. */
export function selectNetwork(state: CheckState, slot: 0 | 1, network: CheckNetwork): CheckState {
  if (state.selected[slot === 0 ? 1 : 0] === network) return state;
  return { ...state, selected: slot === 0 ? [network, state.selected[1]] : [state.selected[0], network] };
}

type Sample = { sharedVersion: 'first' | 'second'; first: { network: string; text: string }; second: { network: string; text: string } };

export function exampleCheck(state: CheckState, example: Sample): CheckState {
  const { first, second } = example;
  if (hasCheckWork(state) || !isCheckNetwork(first.network) || !isCheckNetwork(second.network) || first.network === second.network) return state;
  const shared = example[example.sharedVersion];
  const tailored = example.sharedVersion === 'first' ? second : first;
  return { source: shared.text, selected: [first.network, second.network], edits: { [tailored.network]: tailored.text }, restored: {} };
}

const utf8 = new TextEncoder();

export function checkText(network: CheckNetwork, text: string) {
  const { max, maxBytes } = RULES[network].text;
  const used = countText(network, text);
  const byteOver = maxBytes !== undefined && utf8.encode(text).length > maxBytes;
  return {
    used,
    limit: max,
    difference: max - used,
    byteOver,
    over: used > max || byteOver,
    note: countNoteOf(network, text),
    folded: network === 'linkedin' && used > LINKEDIN_FOLD,
  };
}
