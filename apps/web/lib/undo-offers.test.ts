import { describe, expect, it } from 'vitest';
import { clearUndoOffers, offerUndo, undoFor } from './undo-offers';

describe('Undo offered in a post menu', () => {
  it('is there while its toast is, and a newer offer for the same post replaces it', () => {
    clearUndoOffers();
    const first = () => undefined;
    const second = () => undefined;
    const takeFirst = offerUndo('p1', first);
    expect(undoFor('p1')).toBe(first);
    const takeSecond = offerUndo('p1', second);
    // The older toast closing does not take away the newer offer.
    takeFirst();
    expect(undoFor('p1')).toBe(second);
    takeSecond();
    expect(undoFor('p1')).toBeNull();
    expect(undoFor('p2')).toBeNull();
  });
});
