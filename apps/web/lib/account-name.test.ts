import { describe, expect, it } from 'vitest';
import { askName, closeName, nameProblem, nameWords, NAME_MAX, readName, readNameAskedForTest } from './account-name';

describe('naming a Discord channel', () => {
  const words = nameWords('discord', true);

  it('asks in plain words, first and later', () => {
    expect(words.title).toBe('What should Builtiz call this Discord channel?');
    expect(nameWords('discord', false).title).toBe('Rename this Discord channel');
    expect(words.description).toBe("Discord doesn't tell Builtiz the channel's name. Builtiz shows this name wherever you choose where a post goes.");
    expect(words.label).toBe('Discord channel name');
  });

  it('keeps a name as the API does: spaces run together, at most 60 characters', () => {
    expect(readName('  #releases   on   Acme ')).toBe('#releases on Acme');
    expect(readName('')).toBeNull();
    expect(readName('   ')).toBeNull();
    expect(readName('a'.repeat(NAME_MAX))).toBe('a'.repeat(NAME_MAX));
    expect(readName('a'.repeat(NAME_MAX + 1))).toBeNull();
    expect(readName('🚀'.repeat(NAME_MAX))).not.toBeNull();
    expect(nameProblem('  ', words)).toBe('Type a name for this Discord channel.');
    expect(nameProblem('a'.repeat(61), words)).toBe('Use 60 characters or fewer.');
    expect(nameProblem('#general', words)).toBeNull();
    expect(nameProblem('bell\u0007', words)).toBe('This name holds a hidden character. Type it again instead of pasting it.');
  });

  it('opens only for a network whose accounts the person names, one at a time', () => {
    askName({ id: 'a', network: 'bluesky', name: '' }, true);
    expect(readNameAskedForTest()).toBeNull();
    askName({ id: 'b', network: 'discord', name: '' }, true);
    askName({ id: 'c', network: 'discord', name: '' }, false);
    expect(readNameAskedForTest()?.account.id).toBe('b');
    closeName();
    expect(readNameAskedForTest()).toBeNull();
  });
});


it('offers Builtiz labels on private Telegram chats only', () => {
  const chat = { id: 'private-chat', network: 'telegram' as const, name: 'Sunday volunteers', handle: '' };
  try {
    askName({ ...chat, handle: 'public_volunteers' }, false);
    expect(readNameAskedForTest()).toBeNull();
    askName(chat, true);
    expect(readNameAskedForTest()?.account).toEqual(chat);
    expect(nameWords('telegram', true).label).toBe('Private chat label');
    expect(nameWords('telegram', true).description).toContain('Telegram keeps its title.');
  } finally {
    closeName();
  }
});
