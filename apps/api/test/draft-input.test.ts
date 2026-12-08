import { SOCIAL_NETWORKS } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { refuseDraftWords } from '../src/draft-input.js';

describe('refuseDraftWords', () => {
  it('names every network Builtiz has when a version names one it does not', () => {
    const refusal = refuseDraftWords({ versions: { myspace: 'Hello' } });
    expect(refusal).toMatch(/^Builtiz has no network called "myspace"\. Nothing was saved\. Use /);
    for (const network of SOCIAL_NETWORKS) expect(refusal).toContain(`\`${network}\``);
    expect(refusal).toMatch(/ or `[a-z]+`\.$/);
  });
});
