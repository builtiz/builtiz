import type { Me } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_KEY, createSession, type SessionDeps, type SessionMessage, type UnsavedWork } from './session';

const sam: Me = { user: { id: 'u-sam', email: 'sam@builtiz.test', name: '' }, accountId: 'acct-sam' };
const kim: Me = { user: { id: 'u-kim', email: 'kim@builtiz.test', name: '' }, accountId: 'acct-kim' };

/** A browser's storage that several tabs share. */
function sharedStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
}

/** One browser: tabs made from it share storage and hear each other. */
function browser() {
  const storage = sharedStorage();
  const hearers: Array<{ tab: object; hear: (message: SessionMessage) => void }> = [];
  let signedIn: Me | null = null;
  let apiDown = false;
  function tab() {
    const self = {};
    let forgotten = 0;
    const deps: SessionDeps = {
      fetchMe: async () => {
        if (apiDown) throw new Error('no answer');
        return signedIn;
      },
      endSession: async () => {
        if (apiDown) throw new Error('no answer');
        signedIn = null;
      },
      storage,
      channel: {
        post: (message) => {
          for (const other of hearers) if (other.tab !== self) other.hear(message);
        },
        listen: (hear) => void hearers.push({ tab: self, hear }),
      },
      forgetDrafts: () => {
        forgotten += 1;
      },
    };
    return { session: createSession(deps), forgotten: () => forgotten };
  }
  return {
    storage,
    tab,
    signIn: (me: Me | null) => {
      signedIn = me;
    },
    apiDown: (down: boolean) => {
      apiDown = down;
    },
  };
}

const work = (unsaved: boolean, flushSaves = false): UnsavedWork & { flushed: number } => {
  const self = {
    flushed: 0,
    flush: async () => {
      self.flushed += 1;
      if (flushSaves) unsaved = false;
    },
    hasUnsaved: () => unsaved,
  };
  return self;
};

describe('who is signed in', () => {
  it('starts not knowing, then says signed in or signed out', async () => {
    const b = browser();
    const { session } = b.tab();
    expect(session.state().status).toBe('checking');
    await session.check();
    expect(session.state().status).toBe('signed_out');
    b.signIn(sam);
    await session.check();
    expect(session.state()).toEqual({ status: 'signed_in', me: sam });
    expect(session.account()).toBe('acct-sam');
  });

  it('remembers the account in the browser, so kept text is found before the API has answered', async () => {
    const b = browser();
    b.signIn(sam);
    await b.tab().session.check();
    expect(b.storage.items.get(ACCOUNT_KEY)).toBe('acct-sam');
    // A reload: a new tab knows the account at once.
    expect(b.tab().session.account()).toBe('acct-sam');
  });

  it('when Builtiz does not answer, it does not say signed out and empties nothing', async () => {
    const b = browser();
    b.signIn(sam);
    const first = b.tab();
    await first.session.check();
    b.storage.setItem('builtiz:draft:acct-sam:d1', 'kept');
    b.apiDown(true);
    const tab = b.tab();
    await tab.session.check();
    expect(tab.session.state().status).toBe('unreachable');
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe('kept');
    expect(tab.forgotten()).toBe(0);
    // And a tab that was signed in stays as it is.
    await first.session.check();
    expect(first.session.state().status).toBe('signed_in');
  });
});

describe('a sign-in that ended while working', () => {
  it('keeps everything: the kept text, the drafts in memory, and who was signed in', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    b.storage.setItem('builtiz:draft:acct-sam:d1', 'unsaved words');
    tab.session.refused();
    expect(tab.session.state()).toEqual({ status: 'ended', me: sam });
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe('unsaved words');
    expect(tab.session.account()).toBe('acct-sam');
    expect(tab.forgotten()).toBe(0);
  });

  it('after signing in again, the held save is sent', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    let sent = 0;
    tab.session.onSignedInAgain(() => {
      sent += 1;
    });
    tab.session.refused();
    await tab.session.signedIn();
    expect(tab.session.state().status).toBe('signed_in');
    expect(sent).toBe(1);
    // A first sign-in, with nothing held, sends nothing.
    const fresh = b.tab();
    let freshSent = 0;
    fresh.session.onSignedInAgain(() => {
      freshSent += 1;
    });
    await fresh.session.signedIn();
    expect(freshSent).toBe(0);
  });

  it('a refusal before anyone was signed in is plain signed out, with no dialog', async () => {
    const b = browser();
    const { session } = b.tab();
    session.refused();
    expect(session.state().status).toBe('signed_out');
  });
});

describe('signing out', () => {
  async function signedInTab() {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    b.storage.setItem('builtiz:draft:acct-sam:d1', 'mine');
    b.storage.setItem('builtiz:draft:acct-sam:new', 'mine too');
    b.storage.setItem('builtiz:draft:acct-kim:d9', "someone else's");
    b.storage.setItem('unrelated', 'stays');
    return { b, tab };
  }

  it("empties the drafts in memory and the remembered account, and never another account's kept text", async () => {
    const { b, tab } = await signedInTab();
    b.storage.removeItem('builtiz:draft:acct-sam:d1');
    b.storage.removeItem('builtiz:draft:acct-sam:new');
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(tab.session.state()).toEqual({ status: 'signed_out', me: null });
    expect([...b.storage.items.keys()].sort()).toEqual(['builtiz:draft:acct-kim:d9', 'unrelated']);
    expect(tab.forgotten()).toBe(1);
    expect(tab.session.account()).toBeNull();
  });

  it('saves first', async () => {
    const { b, tab } = await signedInTab();
    const saving = work(true, true);
    // A save that lands clears the draft's kept text, as the saver does.
    const flush = saving.flush;
    saving.flush = async () => {
      await flush();
      b.storage.removeItem('builtiz:draft:acct-sam:d1');
      b.storage.removeItem('builtiz:draft:acct-sam:new');
    };
    tab.session.watchUnsaved(saving);
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(saving.flushed).toBe(1);
  });

  it('stops when text is still not saved, and changes nothing', async () => {
    const { b, tab } = await signedInTab();
    tab.session.watchUnsaved(work(true));
    expect(await tab.session.signOut()).toBe('unsaved');
    expect(tab.session.state().status).toBe('signed_in');
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe('mine');
    expect(tab.forgotten()).toBe(0);
    // The person chose to sign out and delete the text.
    expect(await tab.session.signOut({ deleteUnsaved: true })).toBe('signed_out');
    expect(b.storage.items.has('builtiz:draft:acct-sam:d1')).toBe(false);
    expect(b.storage.items.has('builtiz:draft:acct-sam:new')).toBe(false);
    expect(b.storage.items.get('builtiz:draft:acct-kim:d9')).toBe("someone else's");
  });

  it('stops for unsaved text of a draft that is not on screen, or is open in another tab', async () => {
    const { b, tab } = await signedInTab();
    // Nothing is on this screen (Settings, say), but two drafts still have text kept in the browser.
    tab.session.watchUnsaved(null);
    expect(await tab.session.signOut()).toBe('unsaved');
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe('mine');
    expect(tab.session.state().status).toBe('signed_in');
  });

  it('when Builtiz does not answer, stays signed in and empties nothing', async () => {
    const { b, tab } = await signedInTab();
    b.apiDown(true);
    expect(await tab.session.signOut({ deleteUnsaved: true })).toBe('failed');
    expect(tab.session.state().status).toBe('signed_in');
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe('mine');
    expect(tab.forgotten()).toBe(0);
  });

  it('an answer to "who is signed in" that was asked before the sign-out does not undo it', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    // A check is on its way when the person signs out.
    const late = tab.session.check();
    b.signIn(sam);
    const out = tab.session.signOut();
    await Promise.all([late, out]);
    expect(tab.session.state()).toEqual({ status: 'signed_out', me: null });
    expect(tab.session.account()).toBeNull();
  });
});

describe('other tabs', () => {
  it('a tab with nothing unsaved forgets at once when another tab signs out', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    const two = b.tab();
    await one.session.check();
    await two.session.check();
    await one.session.signOut();
    expect(two.session.state()).toEqual({ status: 'signed_out', me: null });
    expect(two.forgotten()).toBe(1);
  });

  it('text not saved in another tab stops the sign-out, and if the person goes on, that tab forgets too', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    const two = b.tab();
    await one.session.check();
    await two.session.check();
    // The other tab has a draft with text the API does not have yet.
    two.session.watchUnsaved(work(true));
    b.storage.setItem('builtiz:draft:acct-sam:d7', 'typed in the other tab');
    expect(await one.session.signOut()).toBe('unsaved');
    expect(two.session.state().status).toBe('signed_in');
    expect(await one.session.signOut({ deleteUnsaved: true })).toBe('signed_out');
    expect(two.session.state()).toEqual({ status: 'signed_out', me: null });
    expect(two.forgotten()).toBe(1);
  });

  it('a tab whose sign-in had ended forgets as well', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    const two = b.tab();
    await one.session.check();
    await two.session.check();
    two.session.refused();
    await one.session.signOut();
    expect(two.session.state()).toEqual({ status: 'signed_out', me: null });
  });

  it('a tab hears a sign-in in another tab', async () => {
    const b = browser();
    const one = b.tab();
    const two = b.tab();
    await one.session.check();
    await two.session.check();
    b.signIn(sam);
    await one.session.signedIn();
    await Promise.resolve();
    await Promise.resolve();
    expect(two.session.state().status).toBe('signed_in');
  });
});

describe('the next person on the same browser', () => {
  it("never sees the last person's drafts from memory, and is never offered their kept text", async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    b.storage.setItem('builtiz:draft:acct-sam:d1', "sam's words");
    // Sam's sign-in ended (not a sign-out), then Kim signs in on the same browser.
    let sent = 0;
    tab.session.onSignedInAgain(() => {
      sent += 1;
    });
    const held = work(true);
    tab.session.watchUnsaved(held);
    tab.session.refused();
    b.signIn(kim);
    await tab.session.signedIn();
    expect(tab.session.state().me).toEqual(kim);
    // Sam's held save is never sent as Kim, and Kim's sign-out is not held up by Sam's text.
    expect(sent).toBe(0);
    expect(held.flushed).toBe(0);
    expect(tab.session.account()).toBe('acct-kim');
    expect(tab.forgotten()).toBe(1);
    // Sam's kept text stays for Sam, under Sam's account, through Kim's sign-in and sign-out.
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe("sam's words");
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(b.storage.items.get('builtiz:draft:acct-sam:d1')).toBe("sam's words");
  });
});
