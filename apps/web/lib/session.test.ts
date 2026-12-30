import type { Me } from '@builtiz/contracts';
import { describe, expect, it } from 'vitest';
import { NOBODY, SIGN_UP_PLACE_KEY } from './browser-keys';
import { ACCOUNT_KEY, createSession, type SessionDeps, type SessionMessage, type UnsavedWork } from './session';

const sam: Me = { user: { id: 'u-sam', email: 'sam@builtiz.test', name: '' }, accountId: 'acct-sam', timeZone: null };
const kim: Me = { user: { id: 'u-kim', email: 'kim@builtiz.test', name: '' }, accountId: 'acct-kim', timeZone: null };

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
  /** When set, an answer to "who is signed in" waits until it is let go. */
  let hold: Promise<void> | null = null;
  function tab(uploading: () => number = () => 0) {
    const self = {};
    let forgotten = 0;
    const deps: SessionDeps = {
      fetchMe: async () => {
        if (apiDown) throw new Error('no answer');
        const answer = signedIn;
        if (hold) await hold;
        return answer;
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
      uploading,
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
    /** Makes the next answers to "who is signed in" wait. Call the result to let them go. */
    holdAnswers: () => {
      let release = () => {};
      hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      return () => {
        hold = null;
        release();
      };
    },
  };
}

/** A kept text as the saver writes it. */
const kept = (text: string, at = Date.now()) => JSON.stringify({ id: null, title: text, text, revision: null, at });
const textOf = (b: ReturnType<typeof browser>, key: string) => (JSON.parse(b.storage.items.get(key) ?? 'null') as { text?: string } | null)?.text;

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

  it('learns a deletion request on a fresh check without forgetting the current account work', async () => {
    const b = browser();
    b.signIn(sam);
    const { session, forgotten } = b.tab();
    await session.check();
    b.signIn({ ...sam, deletionPending: true });
    await session.check();
    expect(session.state()).toEqual({ status: 'signed_in', me: { ...sam, deletionPending: true } });
    expect(forgotten()).toBe(0);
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
    b.storage.setItem('builtiz:draft:acct-sam:d1', kept('kept'));
    b.apiDown(true);
    const tab = b.tab();
    await tab.session.check();
    expect(tab.session.state().status).toBe('unreachable');
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe('kept');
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
    b.storage.setItem('builtiz:draft:acct-sam:d1', kept('unsaved words'));
    tab.session.refused();
    expect(tab.session.state()).toEqual({ status: 'ended', me: sam });
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe('unsaved words');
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
  async function signedInTab(uploading?: () => number) {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab(uploading);
    await tab.session.check();
    b.storage.setItem('builtiz:draft:acct-sam:d1', kept('mine'));
    b.storage.setItem('builtiz:draft:acct-sam:new', kept('mine too'));
    b.storage.setItem('builtiz:draft:acct-kim:d9', kept("someone else's"));
    b.storage.setItem('unrelated', 'stays');
    return { b, tab };
  }

  it("empties the drafts in memory and the remembered account, and never another account's kept text", async () => {
    const { b, tab } = await signedInTab();
    b.storage.removeItem('builtiz:draft:acct-sam:d1');
    b.storage.removeItem('builtiz:draft:acct-sam:new');
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(tab.session.state()).toEqual({ status: 'signed_out', me: null });
    // What is left: another account's kept text, things that are not ours, and the note that someone signed out here.
    expect([...b.storage.items.keys()].sort()).toEqual(['builtiz:account', 'builtiz:draft:acct-kim:d9', 'unrelated']);
    expect(b.storage.items.get(ACCOUNT_KEY)).toBe(NOBODY);
    expect(tab.forgotten()).toBe(1);
    expect(tab.session.account()).toBeNull();
  });

  it('records that nobody is signed in before it deletes kept text, so a keystroke in another tab cannot write it back', async () => {
    const { b, tab } = await signedInTab();
    const remove = b.storage.removeItem;
    const accountWhenDeleting: Array<string | null> = [];
    b.storage.removeItem = (key: string) => {
      if (key.startsWith('builtiz:draft:acct-sam:')) accountWhenDeleting.push(b.storage.getItem(ACCOUNT_KEY));
      remove(key);
    };
    expect(await tab.session.signOut({ deleteUnsaved: true })).toBe('signed_out');
    expect(accountWhenDeleting).toEqual([NOBODY, NOBODY]);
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
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe('mine');
    expect(tab.forgotten()).toBe(0);
    // The person chose to sign out and delete the text.
    expect(await tab.session.signOut({ deleteUnsaved: true })).toBe('signed_out');
    expect(b.storage.items.has('builtiz:draft:acct-sam:d1')).toBe(false);
    expect(b.storage.items.has('builtiz:draft:acct-sam:new')).toBe(false);
    expect(textOf(b, 'builtiz:draft:acct-kim:d9')).toBe("someone else's");
  });

  it('stops for unsaved text of a draft that is not on screen, or is open in another tab', async () => {
    const { b, tab } = await signedInTab();
    // Nothing is on this screen (Settings, say), but two drafts still have text kept in the browser.
    tab.session.watchUnsaved(null);
    expect(await tab.session.signOut()).toBe('unsaved');
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe('mine');
    expect(tab.session.state().status).toBe('signed_in');
  });

  it('stops while a file is still uploading, and signs out once the person says to stop it', async () => {
    // Closing the tab asks first while a file uploads; signing out stops it too, so it asks the same (#207).
    let under = 1;
    const { b, tab } = await signedInTab(() => under);
    b.storage.removeItem('builtiz:draft:acct-sam:d1');
    b.storage.removeItem('builtiz:draft:acct-sam:new');
    tab.session.watchUnsaved(work(false));
    expect(await tab.session.signOut()).toBe('uploading');
    expect(tab.session.state().status).toBe('signed_in');
    expect(tab.forgotten()).toBe(0);
    expect(await tab.session.signOut({ stopUploads: true })).toBe('signed_out');
    under = 0;
  });

  it('asks about unsaved text first, and that answer stops the uploads too', async () => {
    const { tab } = await signedInTab(() => 2);
    tab.session.watchUnsaved(work(true));
    expect(await tab.session.signOut()).toBe('unsaved');
    expect(tab.session.uploading()).toBe(2);
    expect(await tab.session.signOut({ deleteUnsaved: true })).toBe('signed_out');
  });

  it('signs out at once when nothing is uploading', async () => {
    const { b, tab } = await signedInTab(() => 0);
    b.storage.removeItem('builtiz:draft:acct-sam:d1');
    b.storage.removeItem('builtiz:draft:acct-sam:new');
    tab.session.watchUnsaved(work(false));
    expect(await tab.session.signOut()).toBe('signed_out');
  });

  it('when Builtiz does not answer, stays signed in and empties nothing', async () => {
    const { b, tab } = await signedInTab();
    b.apiDown(true);
    expect(await tab.session.signOut({ deleteUnsaved: true })).toBe('failed');
    expect(tab.session.state().status).toBe('signed_in');
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe('mine');
    expect(tab.forgotten()).toBe(0);
  });

  it('an answer to "who is signed in" that was asked before the sign-out does not undo it', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    // A check is asked, and its answer ("Sam") is still on its way when the person signs out.
    const letGo = b.holdAnswers();
    const late = tab.session.check();
    expect(await tab.session.signOut()).toBe('signed_out');
    letGo();
    await late;
    expect(tab.session.state()).toEqual({ status: 'signed_out', me: null });
    expect(tab.session.account()).toBeNull();
  });

  it('text that is too old, or cannot be read, never stops a sign-out', async () => {
    const { b, tab } = await signedInTab();
    b.storage.removeItem('builtiz:draft:acct-sam:d1');
    b.storage.removeItem('builtiz:draft:acct-sam:new');
    b.storage.setItem('builtiz:draft:acct-sam:old', kept('from long ago', Date.now() - 31 * 24 * 60 * 60 * 1000));
    b.storage.setItem('builtiz:draft:acct-sam:broken', 'not what the saver writes');
    expect(tab.session.unsavedTitles()).toEqual([]);
    expect(await tab.session.signOut()).toBe('signed_out');
  });

  it('a sign-out also forgets the email and place kept for a sign-up on this browser', async () => {
    const { b, tab } = await signedInTab();
    b.storage.setItem(SIGN_UP_PLACE_KEY, JSON.stringify({ email: 'maya@builtiz.test', next: '/settings', at: Date.now() }));
    b.storage.removeItem('builtiz:draft:acct-sam:d1');
    b.storage.removeItem('builtiz:draft:acct-sam:new');
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(b.storage.getItem(SIGN_UP_PLACE_KEY)).toBeNull();
  });

  it('names the drafts whose text signing out would delete', async () => {
    const { tab } = await signedInTab();
    expect(tab.session.unsavedTitles().sort()).toEqual(['mine', 'mine too']);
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
    b.storage.setItem('builtiz:draft:acct-sam:d7', kept('typed in the other tab'));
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

describe('a draft opened by one person, after another person signs in on the browser', () => {
  it('is no longer theirs to send: the tab that held it says so, even before it has heard', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    await one.session.check();
    expect(one.session.stillSignedInAs('acct-sam')).toBe(true);
    one.session.refused();
    // Still Sam's while the sign-in has only ended: the kept text and a later save are Sam's.
    expect(one.session.stillSignedInAs('acct-sam')).toBe(true);

    // Kim arrives signed in on a second tab, as after another account's sign-in page: a fresh page that only checks.
    b.signIn(kim);
    const two = b.tab();
    // Tab one has not heard anything yet (no message has been handled). The browser already says Kim.
    const checking = two.session.check();
    await checking;
    expect(one.session.stillSignedInAs('acct-sam')).toBe(false);
    // And it is told, so it stops showing Sam's draft.
    await Promise.resolve();
    await Promise.resolve();
    expect(one.session.state().me).toEqual(kim);
    expect(one.forgotten()).toBe(1);
  });

  it('is not theirs to send after they signed out either', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    await tab.session.signOut();
    expect(tab.session.stillSignedInAs('acct-sam')).toBe(false);
    expect(tab.session.stillSignedInAs(null)).toBe(false);
  });
});

describe('when asked whether a draft is still its owner\'s to send', () => {
  async function samsTab() {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    return { b, tab };
  }
  it('says no when the browser remembers someone else, though this tab has not heard', async () => {
    const { b, tab } = await samsTab();
    b.storage.setItem(ACCOUNT_KEY, 'acct-kim');
    expect(tab.session.state().me).toEqual(sam);
    expect(tab.session.stillSignedInAs('acct-sam')).toBe(false);
  });
  it('says no when this tab knows someone else is signed in, whatever the browser remembers', async () => {
    const { b, tab } = await samsTab();
    b.signIn(kim);
    await tab.session.check();
    b.storage.setItem(ACCOUNT_KEY, 'acct-sam');
    expect(tab.session.stillSignedInAs('acct-sam')).toBe(false);
  });
  it('says no after a sign-out heard from another tab, even if the browser still remembers the account', async () => {
    const { b, tab } = await samsTab();
    const other = b.tab();
    await other.session.check();
    await other.session.signOut();
    b.storage.setItem(ACCOUNT_KEY, 'acct-sam');
    expect(tab.session.state().status).toBe('signed_out');
    expect(tab.session.stillSignedInAs('acct-sam')).toBe(false);
  });
  it('after another tab signed out, the open draft is no longer asked to save', async () => {
    const { b, tab } = await samsTab();
    const held = work(true);
    tab.session.watchUnsaved(held);
    const other = b.tab();
    await other.session.check();
    await other.session.signOut({ deleteUnsaved: true });
    b.signIn(sam);
    await tab.session.check();
    // Signed in again later: the earlier draft's work is gone from this tab, so nothing of it is flushed at a sign-out.
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(held.flushed).toBe(0);
  });
});

describe('a browser that cannot keep anything', () => {
  function blocked() {
    let signedIn: Me | null = sam;
    const hearers: Array<(message: SessionMessage) => void> = [];
    let asked = 0;
    let ended = 0;
    const tab = () => {
      let mine: ((message: SessionMessage) => void) | undefined;
      return createSession({
        fetchMe: async () => {
          asked += 1;
          // A test must fail, not hang, if tabs ever ask each other without end.
          if (asked > 200) throw new Error('the tabs keep asking each other who is signed in');
          return signedIn;
        },
        endSession: async () => {
          ended += 1;
          signedIn = null;
        },
        // Storage that throws on every use, as a browser with it switched off does.
        storage: {
          getItem: () => {
            throw new Error('blocked');
          },
          setItem: () => {
            throw new Error('blocked');
          },
          removeItem: () => {
            throw new Error('blocked');
          },
          key: () => null,
          length: 0,
        },
        channel: {
          post: (message) => {
            for (const hear of hearers) if (hear !== mine) hear(message);
          },
          listen: (hear) => {
            mine = hear;
            hearers.push(hear);
          },
        },
        forgetDrafts: () => undefined,
      });
    };
    return { tab, asked: () => asked, ended: () => ended };
  }

  it('still lets a person work: their drafts are theirs to open and save', async () => {
    const { tab } = blocked();
    const session = tab();
    await session.check();
    expect(session.state().status).toBe('signed_in');
    expect(session.stillSignedInAs('acct-sam')).toBe(true);
    expect(session.stillSignedInAs('acct-kim')).toBe(false);
    expect(await session.signOut()).toBe('signed_out');
    expect(session.stillSignedInAs('acct-sam')).toBe(false);
  });

  it('says it keeps no text, so no screen promises the text is kept', async () => {
    const { tab } = blocked();
    const session = tab();
    await session.check();
    expect(session.keepsText()).toBe(false);
  });

  it('still stops a sign-out for text on this screen that is not saved, the only place it is known', async () => {
    const { tab, ended } = blocked();
    const session = tab();
    await session.check();
    session.watchUnsaved(work(true));
    expect(await session.signOut()).toBe('unsaved');
    expect(ended()).toBe(0);
    expect(session.state().status).toBe('signed_in');
  });

  it('two tabs do not keep asking each other who is signed in', async () => {
    const { tab, asked } = blocked();
    const one = tab();
    const two = tab();
    await one.check();
    await two.check();
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    // Each tab tells the other once that someone signed in, and then it is quiet.
    const settled = asked();
    expect(settled).toBeLessThanOrEqual(6);
    for (let i = 0; i < 50; i += 1) await Promise.resolve();
    expect(asked()).toBe(settled);
  });
});

describe('with no way for tabs to talk', () => {
  it('a tab that finds nobody signed in, and the browser remembering nobody, forgets like the tab that signed out', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    // Another tab signed out: the cookie is gone, and the browser says so.
    b.signIn(null);
    b.storage.setItem(ACCOUNT_KEY, NOBODY);
    await tab.session.check();
    expect(tab.session.state()).toEqual({ status: 'signed_out', me: null });
    expect(tab.forgotten()).toBe(1);
  });

  it('a tab that finds nobody signed in, with no sign-out on this browser, keeps everything and asks to sign in again', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    b.signIn(null);
    await tab.session.check();
    expect(tab.session.state()).toEqual({ status: 'ended', me: sam });
    expect(tab.forgotten()).toBe(0);
  });

  it("cleared browser storage is not a sign-out: the person's draft stays theirs to save, and nothing is emptied", async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    b.storage.items.clear();
    expect(tab.session.stillSignedInAs('acct-sam')).toBe(true);
    // And if the sign-in has ended as well, the tab asks to sign in again. It does not throw the screen away.
    b.signIn(null);
    await tab.session.check();
    expect(tab.session.state().status).toBe('ended');
    expect(tab.forgotten()).toBe(0);
  });
});

describe('two tabs whose sign-in ended', () => {
  it('signing in again in one closes the dialog in the other', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    const two = b.tab();
    await one.session.check();
    await two.session.check();
    b.signIn(null);
    one.session.refused();
    two.session.refused();
    b.signIn(sam);
    await one.session.signedIn();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(two.session.state().status).toBe('signed_in');
  });

  it('a sign-in made on a fresh page by the same person closes the dialog too, and sends the held save', async () => {
    // The person reset their password in a new tab, or came back from Google: that is a fresh page, not this tab.
    const b = browser();
    b.signIn(sam);
    const working = b.tab();
    await working.session.check();
    b.signIn(null);
    working.session.refused();
    let sent = 0;
    working.session.onSignedInAgain(() => {
      sent += 1;
    });
    b.signIn(sam);
    const fresh = b.tab();
    await fresh.session.check();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(working.session.state().status).toBe('signed_in');
    expect(sent).toBe(1);
  });

  it('tabs already signed in as that person are not asked again', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    await one.session.check();
    let asked = 0;
    const listener = one.session.subscribe(() => {
      asked += 1;
    });
    const fresh = b.tab();
    await fresh.session.check();
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    expect(asked).toBe(0);
    listener();
  });
});

describe('what a check learned', () => {
  it('says signed in, nobody, or no answer, whatever this tab showed before', async () => {
    const b = browser();
    const tab = b.tab();
    await tab.session.check();
    expect(tab.session.state().status).toBe('signed_out');
    // The sign-in screen: already "signed out", so the status alone cannot tell "nobody" from "no answer".
    b.apiDown(true);
    expect(await tab.session.signedIn()).toBe('unreachable');
    b.apiDown(false);
    expect(await tab.session.signedIn()).toBe('nobody');
    b.signIn(sam);
    expect(await tab.session.signedIn()).toBe('signed_in');
  });
});

describe('whether anything would be lost', () => {
  it('says no with nothing typed, and yes for text on screen or kept for another draft', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    expect(tab.session.hasUnsaved()).toBe(false);
    tab.session.watchUnsaved(work(true));
    expect(tab.session.hasUnsaved()).toBe(true);
    tab.session.watchUnsaved(work(false));
    expect(tab.session.hasUnsaved()).toBe(false);
    b.storage.setItem('builtiz:draft:acct-sam:d1', kept('mine'));
    expect(tab.session.hasUnsaved()).toBe(true);
  });
});

describe('whether this browser can keep text', () => {
  it('says yes once storage is known to work', async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    expect(tab.session.keepsText()).toBe(true);
  });
});

describe('a tab that was still asking who is signed in', () => {
  it('is told when another tab signs out, instead of waiting for an answer that is dropped', async () => {
    const b = browser();
    b.signIn(sam);
    const one = b.tab();
    await one.session.check();
    const two = b.tab();
    const letGo = b.holdAnswers();
    const asking = two.session.check();
    await one.session.signOut();
    letGo();
    await asking;
    expect(two.session.state()).toEqual({ status: 'signed_out', me: null });
  });
});

describe('the next person on the same browser', () => {
  it("never sees the last person's drafts from memory, and is never offered their kept text", async () => {
    const b = browser();
    b.signIn(sam);
    const tab = b.tab();
    await tab.session.check();
    b.storage.setItem('builtiz:draft:acct-sam:d1', kept("sam's words"));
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
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe("sam's words");
    expect(await tab.session.signOut()).toBe('signed_out');
    expect(textOf(b, 'builtiz:draft:acct-sam:d1')).toBe("sam's words");
  });
});
