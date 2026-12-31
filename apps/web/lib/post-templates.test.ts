import { ApiProblem } from './drafts-api';
import { describe, it, expect, vi } from 'vitest';
import { canInsertTemplate, deleteTemplate, newDraftFromTemplate, readTemplates, retainedTemplateDraftId, templateDraftFailure, saveTemplate, templateWords } from './post-templates';

function freshStore() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

describe('post templates', () => {
  it('keeps templates by account and removes only the selected template', () => {
    const store = freshStore();
    const one = { id: 'one', name: ' Event ', text: 'Event update' };
    const two = { id: 'two', name: 'Weekly', text: 'What a week!' };
    expect(saveTemplate('abc', store, one)).toBe('saved');
    expect(saveTemplate('abc', store, two)).toBe('saved');
    expect(saveTemplate('abcd', store, one)).toBe('saved');
    expect(readTemplates('abc', store)).toEqual([{ ...one, name: 'Event' }, two]);
    expect(readTemplates('abcd', store)).toEqual([{ ...one, name: 'Event' }]);
    deleteTemplate('abc', store, 'one');
    expect(readTemplates('abc', store)).toEqual([two]);
    expect(readTemplates('abcd', store).length).toBe(1);
  });
  it('refuses duplicate names and ids without replacing the existing text', () => {
    const store = freshStore();
    const one = { id: 'one', name: 'Event', text: 'Original text' };
    expect(saveTemplate('abc', store, one)).toBe('saved');
    expect(saveTemplate('abc', store, { ...one, id: 'two', name: ' event ', text: 'New words' })).toBe('duplicate');
    expect(saveTemplate('abc', store, { ...one, name: 'Other event', text: 'New words' })).toBe('duplicate');
    expect(readTemplates('abc', store)).toEqual([one]);
  });
  it('rejects missing names and empty text, and tolerates malformed saved entries', () => {
    const store = freshStore();
    const one = { id: 'one', name: 'Event', text: 'Original text' };
    expect(saveTemplate('abc', store, { ...one, name: '   ' })).toBe('name');
    expect(saveTemplate('abc', store, { ...one, text: '   ' })).toBe('text');
    expect(saveTemplate('abc', store, one)).toBe('saved');
    store.setItem('builtiz:post-template:v1:abc:broken', 'not JSON');
    expect(readTemplates('abc', store)).toEqual([one]);
  });
  it('refuses to insert over existing, changed, or unsaved words', () => {
    const empty = { phase: 'ready', saveState: 'idle', text: '', versions: {}, posts: [], formattedWords: [] } as const;
    const draft = { ...empty, posts: [], formattedWords: [] };
    expect(canInsertTemplate(draft)).toBe(true);
    expect(canInsertTemplate({ ...draft, text: 'A draft' })).toBe(false);
    expect(canInsertTemplate({ ...draft, versions: { discord: 'Crew words' } })).toBe(false);
    expect(canInsertTemplate({ ...draft, saveState: 'saving' })).toBe(false);
    expect(canInsertTemplate({ ...draft, saveState: 'changed_elsewhere' })).toBe(false);
    expect(templateWords({ ...draft, text: 'Words', saveState: 'saved' })).toBe('Words');
    expect(templateWords({ ...draft, text: 'Words', saveState: 'unsaved' })).toBeNull();
    expect(templateWords({ ...draft, text: '*a*', saveState: 'saved', formattedWords: ['shared'] })).toBeNull();
  });
});

describe('creating a new draft from a template', () => {
  function deps() {
    return {
      stillHere: vi.fn(() => true),
      uploadsPending: vi.fn(() => false),
      flush: vi.fn(async () => {}),
      snapshot: vi.fn(() => ({ phase: 'ready' as const, saveState: 'saved' as const })),
      create: vi.fn(async (_draft: {id: string; title: string; text: string}) => ({})),
    };
  }
  const input = { id: 'new-draft', text: 'Join us!' };

  it('flushes the current draft before creating a distinct draft with words only', async () => {
    const api = deps();
    expect(await newDraftFromTemplate(input, api)).toBe('created');
    expect(api.create).toHaveBeenCalledExactlyOnceWith({ id: 'new-draft', title: '', text: 'Join us!' });
    expect(api.flush.mock.invocationCallOrder[0]).toBeLessThan(api.create.mock.invocationCallOrder[0]!);
  });

  it('refuses to leave a draft with unsaved or conflicting words or pending files', async () => {
    const api = deps();
    for (const saveState of ['unsaved', 'saving', 'failed', 'changed_elsewhere', 'gone'] as const) {
      const snapshot = () => ({ phase: 'ready' as const, saveState });
      expect(await newDraftFromTemplate(input, { ...api, snapshot })).toBe('save');
    }
    api.uploadsPending.mockReturnValue(true);
    expect(await newDraftFromTemplate(input, api)).toBe('save');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('does not create after sign-in or navigation changes while flushing', async () => {
    const api = deps();
    api.flush.mockImplementationOnce(async () => { api.stillHere.mockReturnValue(false); });
    expect(await newDraftFromTemplate(input, api)).toBe('left');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('reuses the caller ID on retry and never navigates after ownership changes during the create', async () => {
    const api = deps();
    api.create.mockRejectedValueOnce(new Error('lost response'));
    expect(await newDraftFromTemplate(input, api)).toBe('unconfirmed');
    api.create.mockImplementationOnce(async () => { api.stillHere.mockReturnValue(false); return {}; });
    expect(await newDraftFromTemplate(input, api)).toBe('left');
    expect(api.create).toHaveBeenCalledTimes(2);
    expect(api.create.mock.calls[0]).toEqual(api.create.mock.calls[1]);
  });
});

describe('recovering a template draft creation', () => {
  it('treats known pre-write HTTP refusals as definite and a conflict as an unavailable ID', () => {
    for (const status of [400, 401, 403, 404, 405, 413, 415, 422, 429]) {
      expect(templateDraftFailure(new ApiProblem(status))).toBe('refused');
    }
    expect(templateDraftFailure(new ApiProblem(409))).toBe('id_taken');
    for (const status of [0, 408, 499, 500, 502, 503]) {
      expect(templateDraftFailure(new ApiProblem(status))).toBe('unconfirmed');
    }
    expect(templateDraftFailure(new Error('connection lost'))).toBe('unconfirmed');
  });

  it('retains an uncertain ID across selection changes but releases definitely rejected attempts', () => {
    const initial = 'one';
    expect(retainedTemplateDraftId(initial, undefined, 'refused')).toBeUndefined();
    expect(retainedTemplateDraftId(initial, undefined, 'id_taken')).toBeUndefined();
    const uncertain = retainedTemplateDraftId(initial, undefined, 'unconfirmed');
    expect(uncertain).toBe(initial);
    // A later permission error or blocked local save cannot settle an earlier lost response.
    expect(retainedTemplateDraftId(initial, uncertain, 'refused')).toBe(initial);
    expect(retainedTemplateDraftId(initial, uncertain, 'save')).toBe(initial);
    // A conflict says the ID cannot refer to an active draft of the current account.
    expect(retainedTemplateDraftId(initial, uncertain, 'id_taken')).toBeUndefined();
    expect(retainedTemplateDraftId(initial, uncertain, 'created')).toBeUndefined();
  });

  it('returns the definitive error through the create action', async () => {
    const deps = {
      stillHere: () => true,
      uploadsPending: () => false,
      flush: async () => {},
      snapshot: () => ({ phase: 'ready' as const, saveState: 'saved' as const }),
      create: async () => { throw new ApiProblem(409); },
    };
    expect(await newDraftFromTemplate({id: 'one', text: 'Words'}, deps)).toBe('id_taken');
    expect(await newDraftFromTemplate({id: 'one', text: 'Words'}, {
      ...deps, create: async () => { throw new ApiProblem(400); },
    })).toBe('refused');
  });
});
