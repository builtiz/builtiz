import type { ConnectRefused, Network } from '@builtiz/connectors';

export type NetworkFailure =
  | { kind: 'key_not_in_use' }
  | { kind: 'key_refusal_response' }
  | { kind: 'publish_sign_in_unreadable'; network: Network }
  | { kind: 'connect_refused'; problem: ConnectRefused['problem'] }
  | { kind: 'sign_in_not_finished'; network: Network; problem: 'canceled' | 'posting_not_allowed' }
  | { kind: 'return_refused'; network: Network; problem: ConnectRefused['problem'] }
  | { kind: 'return_unfinished'; network: Network }
  | { kind: 'address_refused'; network: Network; problem: ConnectRefused['problem'] }
  | { kind: 'server_unreachable'; network: Network }
  | { kind: 'refused_sign_out'; network: Network }
  | { kind: 'sign_out_failed'; network: Network }
  | { kind: 'renewal_deferred'; network: Network }
  | { kind: 'quiet_renewal_unreadable'; network: Network }
  | { kind: 'quiet_renewal_failed'; network: Network };

/** Provider and encryption errors can carry account text, replies or tokens. Keep only structured safe fields. */
export function networkFailureLine(failure: NetworkFailure): string {
  switch (failure.kind) {
    case 'key_not_in_use':
      return '[social-accounts] a token key could not be used; private details omitted';
    case 'key_refusal_response':
      return '[api] a key refusal could not be answered; private details omitted';
    case 'publish_sign_in_unreadable':
      return `[publish] a ${failure.network} sign-in could not be read; private details omitted`;
    case 'connect_refused':
      return `[social-accounts] connect refused: ${failure.problem}; private details omitted`;
    case 'sign_in_not_finished':
      return `[social-accounts] ${failure.network} sign-in not finished: ${failure.problem}; private details omitted`;
    case 'return_refused':
      return `[social-accounts] ${failure.network} connect refused: ${failure.problem}; private details omitted`;
    case 'return_unfinished':
      return `[social-accounts] a ${failure.network} return could not be finished; private details omitted`;
    case 'address_refused':
      return `[social-accounts] ${failure.network} address refused: ${failure.problem}; private details omitted`;
    case 'server_unreachable':
      return `[social-accounts] ${failure.network} server could not be reached; private details omitted`;
    case 'refused_sign_out':
      return `[social-accounts] a ${failure.network} sign-in from a refused connect was not ended; private details omitted`;
    case 'sign_out_failed':
      return `[social-accounts] a ${failure.network} sign-in was not ended at the network; private details omitted`;
    case 'renewal_deferred':
      return `[renew] a ${failure.network} renewal was put off; private details omitted`;
    case 'quiet_renewal_unreadable':
      return `[social-accounts] a ${failure.network} quiet renewal could not read the sign-in; private details omitted`;
    case 'quiet_renewal_failed':
      return `[social-accounts] a ${failure.network} quiet renewal failed and will be tried again in 1 day; private details omitted`;
  }
}
