import { describe, expect, it } from 'vitest';
import { addressHint, addressProblemWords, addressWords, leaving, readAddress } from './address-connect';

describe('a Mastodon address', () => {
  it('is read with or without its first @, with no spaces, the server in small letters', () => {
    expect(readAddress('@maya@mastodon.social')).toBe('@maya@mastodon.social');
    expect(readAddress(' maya@Mastodon.Social ')).toBe('@maya@mastodon.social');
    expect(readAddress('maya_dev@fosstodon.org')).toBe('@maya_dev@fosstodon.org');
  });

  it('is refused when it lacks a part', () => {
    for (const typed of ['', 'maya', '@maya', 'mastodon.social', '@maya@', '@maya@localhost', 'maya@@mastodon.social']) expect(readAddress(typed)).toBeNull();
    // A copied profile link is read as the address it shows.
    expect(readAddress('https://Mastodon.Social/@maya/')).toBe('@maya@mastodon.social');
    expect(readAddress('https://mastodon.social/@maya/123')).toBeNull();
  });

  it('says what to type, where it goes, and each problem in a whole sentence', () => {
    expect(addressWords('mastodon')).toEqual({ title: 'Connect Mastodon', label: 'Your Mastodon address', example: '@name@mastodon.social', button: 'Continue', going: 'Opening Mastodon…' });
    expect(addressHint('mastodon')).toBe('It looks like @name@mastodon.social. Builtiz opens the sign-in page for your Mastodon account. You allow posting there, then return here.');
    expect(addressProblemWords('mastodon', 'no_address', '')).toBe('Enter your Mastodon address, like @name@mastodon.social.');
    expect(addressProblemWords('mastodon', 'address_shape', 'maya')).toBe('That is not a Mastodon address. Write it with both parts, like @name@mastodon.social.');
    expect(addressProblemWords('mastodon', 'address_not_found', 'nobody@one.example')).toBe("Builtiz couldn't find @nobody@one.example. Check the spelling of both parts.");
    expect(addressProblemWords('mastodon', 'network_unreachable', '@maya@down.example')).toBe("Builtiz couldn't reach down.example. Check the part after the last @, or try again in 1 minute.");
  });
});

describe('where the browser goes after Continue', () => {
  it('names the server\'s host on the button, and leaves at once when it is the address\'s own', () => {
    expect(leaving('mastodon', 'https://mastodon.social/oauth/authorize?client_id=1', '@maya@mastodon.social')).toEqual({ going: 'Opening mastodon.social…', handOff: null, pauseMs: 0 });
    expect(leaving('mastodon', 'https://social.example.com/oauth/authorize', '@maya@example.com')).toEqual({ going: 'Opening social.example.com…', handOff: null, pauseMs: 0 });
  });

  it('says so, and waits long enough to read it, when the sign-in page is on another host', () => {
    expect(leaving('mastodon', 'https://ap.other.example/oauth/authorize', '@maya@alias.example')).toEqual({
      going: 'Opening ap.other.example…',
      handOff: 'Your address is on alias.example, and its sign-in page is on ap.other.example.',
      pauseMs: 1500,
    });
  });

  it('names the server a stand-in on this machine stands in for', () => {
    expect(leaving('mastodon', 'http://localhost:4650/s/ap.alias.example/oauth/authorize', '@maya@alias.example').going).toBe('Opening ap.alias.example…');
  });

  it('falls back to the network\'s name for an address it cannot read', () => {
    expect(leaving('mastodon', 'not an address', '@maya@mastodon.social')).toEqual({ going: 'Opening Mastodon…', handOff: null, pauseMs: 0 });
  });
});
