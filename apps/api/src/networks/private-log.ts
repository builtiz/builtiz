import type { ConnectRefused, Network } from '@builtiz/connectors';

export type NetworkFailure =
  | { kind: 'key_not_in_use' }
  | { kind: 'connect_refused'; problem: ConnectRefused['problem'] }
  | { kind: 'address_refused'; network: Network; problem: ConnectRefused['problem'] }
  | { kind: 'server_unreachable'; network: Network }
  | { kind: 'renewal_deferred'; network: Network };

/** Provider and encryption errors can carry account text, replies or tokens. Keep only structured safe fields. */
export function networkFailureLine(failure: NetworkFailure): string {
  switch (failure.kind) {
    case 'key_not_in_use':
      return '[social-accounts] a token key could not be used; private details omitted';
    case 'connect_refused':
      return `[social-accounts] connect refused: ${failure.problem}; private details omitted`;
    case 'address_refused':
      return `[social-accounts] ${failure.network} address refused: ${failure.problem}; private details omitted`;
    case 'server_unreachable':
      return `[social-accounts] ${failure.network} server could not be reached; private details omitted`;
    case 'renewal_deferred':
      return `[renew] a ${failure.network} renewal was put off; private details omitted`;
  }
}
