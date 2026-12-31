import type { Network } from '@builtiz/connectors/rules';

interface PlanScenario {
  id: string;
  name: string;
  role: string;
  description: string;
  networkPair: [Network, Network];
  updates: number;
  xLinkOrImagePosts: number;
}

/** Fictional examples with one account on each selected network. */
export const PLAN_SCENARIOS: readonly PlanScenario[] = [
  {
    id: 'maya',
    name: 'Maya',
    role: 'Local event organiser',
    description: 'Shares a weekly invitation on Bluesky and meeting details on Discord.',
    networkPair: ['bluesky', 'discord'],
    updates: 4,
    xLinkOrImagePosts: 0,
  },
  {
    id: 'arun',
    name: 'Arun',
    role: 'Community manager',
    description: 'Shares three announcements a week with Discord and Telegram communities.',
    networkPair: ['discord', 'telegram'],
    updates: 12,
    xLinkOrImagePosts: 0,
  },
  {
    id: 'lea',
    name: 'Lea',
    role: 'Independent newsletter writer',
    description: 'Shares frequent updates on Bluesky and X, including 30 article links on X.',
    networkPair: ['bluesky', 'x'],
    updates: 35,
    xLinkOrImagePosts: 30,
  },
];

export function findScenario(id: string | null, eligible: readonly Network[]): PlanScenario | undefined {
  return PLAN_SCENARIOS.find(scenario => scenario.id === id &&
    scenario.networkPair.every(network => eligible.includes(network)));
}
