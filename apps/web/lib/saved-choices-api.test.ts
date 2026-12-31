import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteSavedChoice, listSavedChoices, saveChoice, SavedChoicesProblem } from './saved-choices-api';

const ID = '11111111-2222-4333-8444-555555555555';
const SOCIAL = '99999999-2222-4333-8444-555555555555';
const choice = { id: ID, name: 'Launch', socialAccountIds: [SOCIAL], createdAt: '2026-11-25T10:00:00.000Z', updatedAt: '2026-11-25T10:00:00.000Z' };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function answerWith(response: Response | Error) {
  const fetched = vi.fn(async (_address: string, _init: RequestInit) => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetched);
  return fetched;
}

afterEach(() => vi.unstubAllGlobals());

describe('saved choices', () => {
  it('lists them, for the account the call is meant for', async () => {
    const fetched = answerWith(json(200, { savedChoices: [choice] }));
    expect(await listSavedChoices('acc-1')).toEqual([choice]);
    const [address, init] = fetched.mock.calls[0]!;
    expect(address).toBe('/api/saved-choices');
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ 'x-builtiz-account': 'acc-1' });
  });

  it('preserves the unavailable count and rejects malformed counts', async () => {
    const partial = { ...choice, unavailableCount: 1 };
    answerWith(json(200, { savedChoices: [partial] }));
    expect(await listSavedChoices('acc-1')).toEqual([partial]);
    for (const unavailableCount of [-1, 0.5, '1', null, Number.MAX_SAFE_INTEGER + 1]) {
      answerWith(json(200, { savedChoices: [{ ...choice, unavailableCount }] }));
      await expect(listSavedChoices('acc-1')).rejects.toMatchObject({ status: 502 });
    }
  });

  it('saves one by PUT under the caller’s id, as JSON, from this app’s own page', async () => {
    const fetched = answerWith(json(200, choice));
    expect(await saveChoice(ID, { name: 'Launch', socialAccountIds: [SOCIAL] }, 'acc-1')).toEqual(choice);
    const [address, init] = fetched.mock.calls[0]!;
    expect(address).toBe(`/api/saved-choices/${ID}`);
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({ name: 'Launch', socialAccountIds: [SOCIAL] });
    expect(init.headers).toMatchObject({ 'content-type': 'application/json', 'x-builtiz-client': 'web', 'x-builtiz-account': 'acc-1' });
  });

  it('carries the API’s sentence for a refusal, and none for a server failure', async () => {
    answerWith(json(409, { message: 'Another saved choice already has this name. Nothing was saved. Choose another name.' }));
    const taken = await saveChoice(ID, { name: 'Launch', socialAccountIds: [SOCIAL] }, 'acc-1').catch((problem: unknown) => problem);
    expect(taken).toBeInstanceOf(SavedChoicesProblem);
    expect(taken).toMatchObject({ status: 409, sentence: 'Another saved choice already has this name. Nothing was saved. Choose another name.' });
    answerWith(json(500, { message: 'internal words' }));
    expect(await listSavedChoices('acc-1').catch((problem: unknown) => problem)).toMatchObject({ status: 500, sentence: null });
    answerWith(new TypeError('offline'));
    expect(await listSavedChoices('acc-1').catch((problem: unknown) => problem)).toMatchObject({ status: 0 });
  });

  it('refuses an answer without the promised shape', async () => {
    answerWith(json(200, { savedChoices: [{ ...choice, socialAccountIds: 'x' }] }));
    expect(await listSavedChoices('acc-1').catch((problem: unknown) => problem)).toMatchObject({ status: 502 });
    answerWith(json(200, { id: ID }));
    expect(await saveChoice(ID, { name: 'A', socialAccountIds: [SOCIAL] }, 'acc-1').catch((problem: unknown) => problem)).toMatchObject({ status: 502 });
  });

  it('deletes one, and one already gone counts as deleted', async () => {
    const fetched = answerWith(new Response(null, { status: 204 }));
    await deleteSavedChoice(ID, 'acc-1');
    expect(fetched.mock.calls[0]![0]).toBe(`/api/saved-choices/${ID}`);
    expect(fetched.mock.calls[0]![1]).toMatchObject({ method: 'DELETE', headers: { 'x-builtiz-client': 'web' } });
    answerWith(json(404, { message: "Builtiz couldn't find this saved choice. It may have been deleted." }));
    await expect(deleteSavedChoice(ID, 'acc-1')).resolves.toBeUndefined();
  });
});
