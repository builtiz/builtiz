import { afterEach, describe, expect, it } from 'vitest';
import { forgetFailedPictures, photoRefreshSettled, pictureFailed, pictureKnownToFail, usableLink, usablePicture, whenPictureFails } from './account-picture';

afterEach(() => forgetFailedPictures());

describe('which picture address may be shown', () => {
  it('shows a whole https address', () => {
    expect(usablePicture('https://cdn.bsky.app/img/avatar/plain/did:plc:abc/xyz@jpeg')).toBe('https://cdn.bsky.app/img/avatar/plain/did:plc:abc/xyz@jpeg');
    expect(usablePicture('  https://cdn.example.test/avatar.png  ')).toBe('https://cdn.example.test/avatar.png');
    expect(usablePicture('HTTPS://CDN.example.test/a.png')).toBe('https://cdn.example.test/a.png');
  });

  it('shows nothing for no address', () => {
    expect(usablePicture(null)).toBeNull();
    expect(usablePicture(undefined)).toBeNull();
    expect(usablePicture('')).toBeNull();
    expect(usablePicture('   ')).toBeNull();
  });

  it('refuses everything that is not https', () => {
    for (const address of [
      'http://cdn.example.test/avatar.png',
      'data:image/png;base64,AAAA',
      'javascript:alert(1)',
      'blob:https://builtiz.test/1',
      '//cdn.example.test/avatar.png',
      '/avatar.png',
      'avatar.png',
      'ftp://cdn.example.test/avatar.png',
      'https:avatar.png',
      'https://',
    ]) {
      expect(usablePicture(address), address).toBeNull();
    }
  });

  it('refuses an address with a sign-in written into it, and one that is too long', () => {
    expect(usablePicture('https://name:secret@cdn.example.test/a.png')).toBeNull();
    expect(usablePicture('https://name@cdn.example.test/a.png')).toBeNull();
    expect(usablePicture(`https://cdn.example.test/${'a'.repeat(2100)}`)).toBeNull();
  });

  it('refuses an address in numbers or with a port, so a network never makes the browser call the person\'s own network', () => {
    for (const address of ['https://192.168.1.1/a.png', 'https://0x7f.1/a.png', 'https://2130706433/a.png', 'https://[::1]/a.png', 'https://[::ffff:10.0.0.1]/a.png', 'https://cdn.example.test:8443/a.png']) {
      expect(usablePicture(address), address).toBeNull();
      expect(usableLink(address), address).toBeNull();
    }
    expect(usablePicture('https://cdn.example.test:443/a.png')).toBe('https://cdn.example.test/a.png');
  });
});

describe('which post address may be shown as "View on …"', () => {
  it('shows a whole https address, and nothing else', () => {
    expect(usableLink('https://social.example/@maya/1')).toBe('https://social.example/@maya/1');
    for (const address of ['javascript:alert(1)', 'http://social.example/@maya/1', 'https://me:pw@social.example/1', '/calendar', '', null, undefined]) {
      expect(usableLink(address), String(address)).toBeNull();
    }
  });
});

describe('a picture that did not load', () => {
  it('is remembered for this tab, so it is not asked for again', () => {
    expect(pictureKnownToFail('https://cdn.example.test/a.png')).toBe(false);
    pictureFailed('https://cdn.example.test/a.png');
    expect(pictureKnownToFail('https://cdn.example.test/a.png')).toBe(true);
    expect(pictureKnownToFail('https://cdn.example.test/b.png')).toBe(false);
  });
});

it('clears just the successfully retried address from the failed pictures', () => {
  const first = 'https://cdn.example.test/first.png';
  const second = 'https://cdn.example.test/second.png';
  pictureFailed(first);
  pictureFailed(second);
  photoRefreshSettled(first, true);
  expect(pictureKnownToFail(first)).toBe(false);
  expect(pictureKnownToFail(second)).toBe(true);
});

it('records an explicit image failure without asking the connector again', () => {
  const address = 'https://cdn.example.test/manual.png';
  const heard: string[] = [];
  const stop = whenPictureFails((failed) => heard.push(failed));
  photoRefreshSettled(address, false);
  expect(pictureKnownToFail(address)).toBe(true);
  expect(heard).toEqual([]);
  stop();
});

describe('who hears that a picture did not load', () => {
  it('is told once per address, so the network is asked to read it again once', () => {
    const heard: string[] = [];
    const stop = whenPictureFails((address) => heard.push(address));
    pictureFailed('https://cdn.example.test/a.png');
    pictureFailed('https://cdn.example.test/a.png');
    pictureFailed('https://cdn.example.test/b.png');
    stop();
    pictureFailed('https://cdn.example.test/c.png');
    expect(heard).toEqual(['https://cdn.example.test/a.png', 'https://cdn.example.test/b.png']);
  });
});
