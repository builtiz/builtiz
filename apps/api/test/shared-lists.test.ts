import * as connectors from '@builtiz/connectors';
import * as contracts from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';

/**
 * The connectors and the contracts each write down the same lists: neither package imports the other (the web app
 * loads both, and the contracts stay free of the connectors' code). The engine saves a connector's code on a post, and
 * the API answers only a code the contracts know: one missing there would reach the person as a failed post with no
 * reason. So the lists are held equal here, at run time and by the compiler, and a code added to one alone fails.
 */

const sorted = (list: readonly string[]) => [...list].sort();

/** True only when the two types are each assignable to the other. */
// Identical, not only assignable both ways: an optional field added to one side alone is assignable both ways.
type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const same = <A, B>(_proof: Same<A, B>) => undefined;

describe('one list of codes, written in two packages', () => {
  it("a post's problems: the codes a connector answers are the codes the API answers", () => {
    expect(sorted(contracts.POST_PROBLEMS)).toEqual(sorted(connectors.PROBLEMS));
    same<connectors.Problem, contracts.PostProblem>(true);
  });

  it("a connect's problems: the connectors' codes, and the one the API adds itself (too many tries)", () => {
    // `too_many_tries` is the API's own refusal, counted before any connector is asked.
    expect(sorted(contracts.CONNECT_PROBLEMS)).toEqual(sorted([...connectors.CONNECT_PROBLEMS, 'too_many_tries']));
    expect(connectors.CONNECT_PROBLEMS as readonly string[]).not.toContain('too_many_tries');
    same<connectors.ConnectProblem | 'too_many_tries', contracts.ConnectProblem>(true);
  });

  it('why an account is left out before Schedule', () => {
    expect(sorted(contracts.SCHEDULE_PROBLEMS)).toEqual(sorted(connectors.SCHEDULE_PROBLEMS));
    same<connectors.ScheduleProblem, contracts.ScheduleProblem>(true);
  });

  it('what an allowance counts', () => {
    expect(sorted(contracts.ALLOWANCE_KINDS)).toEqual(sorted(connectors.ALLOWANCE_KINDS));
    same<connectors.AllowanceKind, contracts.AllowanceKind>(true);
  });

  it('the networks, in the same order', () => {
    expect([...contracts.SOCIAL_NETWORKS]).toEqual([...connectors.NETWORKS]);
    same<connectors.Network, contracts.SocialNetwork>(true);
    same<connectors.PostNetwork, contracts.PostNetwork>(true);
  });

  it("what an account may choose (TikTok's tab): the connector's answer is the shape the web app checks", () => {
    same<connectors.AccountChoices, contracts.AccountChoices>(true);
    const answer: Required<connectors.AccountChoices> = { nickname: 'Maya', visibilities: ['SELF_ONLY'], commentsOff: false, duetOff: true, stitchOff: true, maxVideoSeconds: 600, mustBePrivate: false };
    expect(contracts.isAccountChoices(answer)).toBe(true);
  });

  it('no list holds a code twice', () => {
    for (const list of [connectors.PROBLEMS, contracts.POST_PROBLEMS, connectors.CONNECT_PROBLEMS, contracts.CONNECT_PROBLEMS, connectors.SCHEDULE_PROBLEMS, contracts.SCHEDULE_PROBLEMS]) {
      expect(new Set<string>(list).size).toBe(list.length);
    }
  });
});
