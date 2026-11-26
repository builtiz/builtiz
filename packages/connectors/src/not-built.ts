import type { Connector } from './contract.js';
import type { Network } from './rules.js';
import type { NetworkRules } from './rules-shape.js';

/**
 * The connector of a network whose own pull request has not filled its folder yet. It says so (`notBuilt`), so it
 * is never offered, and every call refuses: nothing can reach a network through it.
 */
export function notBuiltConnector(network: Network, rules: NetworkRules): Connector {
  const refuse = (): never => {
    throw new Error(`${rules.name} is not built yet.`);
  };
  return {
    network,
    rules,
    notBuilt: true,
    newPostKey: refuse,
    needsRefresh: () => false,
    refresh: async () => refuse(),
    signOut: async () => undefined,
    prepare: async () => refuse(),
    publish: async () => refuse(),
    findPost: async () => 'cannot_check',
  };
}
