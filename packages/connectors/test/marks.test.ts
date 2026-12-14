import { describe, expect, it } from 'vitest';
import { countText, overLimit, readMarks, telegramEntities, toggleMark, wordsWithoutMarks } from '../src/index.js';

/** Bold and italic, written as Discord writes them: `**bold**` and `*italic*` (Register 13 Dec, 51). */
describe('reading the marks in a person\'s words', () => {
  it('finds bold and italic, and gives the words without the marks', () => {
    const read = readMarks('Shipped **v2** with *dark* mode');
    expect(read.text).toBe('Shipped v2 with dark mode');
    expect(read.entities).toEqual([
      { type: 'bold', offset: 8, length: 2 },
      { type: 'italic', offset: 16, length: 4 },
    ]);
  });

  it('counts offsets in UTF-16 units, so an emoji before a mark moves it by 2', () => {
    const read = readMarks('🚀 **launch** day');
    expect(read.text).toBe('🚀 launch day');
    expect(read.entities).toEqual([{ type: 'bold', offset: 3, length: 6 }]);
    expect(read.text.slice(3, 9)).toBe('launch');
    // A family emoji is 11 units.
    const family = readMarks('👨‍👩‍👧‍👦 *hi*');
    expect(family.entities).toEqual([{ type: 'italic', offset: 12, length: 2 }]);
  });

  it('keeps an emoji inside a mark whole', () => {
    const read = readMarks('**🚀 go**');
    expect(read.text).toBe('🚀 go');
    expect(read.entities).toEqual([{ type: 'bold', offset: 0, length: 5 }]);
  });

  it('leaves a lone star, a star with a space after, and stars a person typed as maths as they are', () => {
    expect(readMarks('5 * 3 = 15').text).toBe('5 * 3 = 15');
    expect(readMarks('5 * 3 = 15').entities).toEqual([]);
    expect(readMarks('a lone *star').text).toBe('a lone *star');
    expect(readMarks('a lone *star').entities).toEqual([]);
    expect(readMarks('trailing star*').text).toBe('trailing star*');
    expect(readMarks('** not bold **').entities).toEqual([]);
    expect(readMarks('** not bold **').text).toBe('** not bold **');
    expect(readMarks('**').text).toBe('**');
    expect(readMarks('****').text).toBe('****');
    expect(readMarks('*').text).toBe('*');
  });

  it('reads `2*3*4` as Discord does: the 3 is italic', () => {
    const read = readMarks('2*3*4');
    expect(read.text).toBe('234');
    expect(read.entities).toEqual([{ type: 'italic', offset: 1, length: 1 }]);
  });

  it('takes a star written `\\*` as a star', () => {
    const read = readMarks('a \\*star\\* not italic');
    expect(read.text).toBe('a *star* not italic');
    expect(read.entities).toEqual([]);
    expect(readMarks('**a \\* b**').text).toBe('a * b');
    expect(readMarks('**a \\* b**').entities).toEqual([{ type: 'bold', offset: 0, length: 5 }]);
    // A backslash before anything else stays.
    expect(readMarks('C:\\path').text).toBe('C:\\path');
  });

  it('nests italic inside bold and bold inside italic', () => {
    const read = readMarks('**bold *both* bold**');
    expect(read.text).toBe('bold both bold');
    expect(read.entities).toEqual([
      { type: 'bold', offset: 0, length: 14 },
      { type: 'italic', offset: 5, length: 4 },
    ]);
    const other = readMarks('*it **both** it*');
    expect(other.text).toBe('it both it');
    expect(other.entities).toEqual([
      { type: 'italic', offset: 0, length: 10 },
      { type: 'bold', offset: 3, length: 4 },
    ]);
  });

  it('reads three stars as bold and italic together', () => {
    const read = readMarks('***big*** news');
    expect(read.text).toBe('big news');
    expect(read.entities).toEqual([
      { type: 'bold', offset: 0, length: 3 },
      { type: 'italic', offset: 0, length: 3 },
    ]);
  });

  it('a bold closed across an open italic keeps the italic\'s star as a star', () => {
    const read = readMarks('**a *b**');
    expect(read.text).toBe('a *b');
    expect(read.entities).toEqual([{ type: 'bold', offset: 0, length: 4 }]);
  });

  it('does not run a mark across a new line, as Discord does not', () => {
    const read = readMarks('*one\ntwo*');
    expect(read.entities).toEqual([]);
    expect(read.text).toBe('*one\ntwo*');
  });

  it('gives where each mark and each styled run is in the words as typed, for the editor', () => {
    const read = readMarks('a **b *c* d** e');
    expect(read.marks).toEqual([
      { start: 2, end: 4 },
      { start: 6, end: 7 },
      { start: 8, end: 9 },
      { start: 11, end: 13 },
    ]);
    expect(read.runs).toEqual([
      { start: 4, end: 6, bold: true, italic: false },
      { start: 7, end: 8, bold: true, italic: true },
      { start: 9, end: 11, bold: true, italic: false },
    ]);
  });
});

describe('what Telegram is sent', () => {
  it('formatted words go without marks, with bold and italic as entities', () => {
    expect(telegramEntities('**Big** day', true)).toEqual({ text: 'Big day', entities: [{ type: 'bold', offset: 0, length: 3 }] });
  });

  it('words never formatted keep every star, with no entities', () => {
    expect(telegramEntities('**Big** day 2*3*4', false)).toEqual({ text: '**Big** day 2*3*4', entities: [] });
  });

  it('counts Telegram without the marks only where the words are formatted', () => {
    const words = `**${'a'.repeat(4096)}**`;
    expect(countText('telegram', words, true)).toBe(4096);
    expect(overLimit('telegram', words, null, true)).toBe(0);
    expect(overLimit('telegram', words)).toBe(4);
    // Discord counts the marks: it gets them.
    expect(countText('discord', '**ab**', true)).toBe(6);
  });

  it('wordsWithoutMarks is what a preview shows', () => {
    expect(wordsWithoutMarks('a **b** \\*', true)).toBe('a b *');
    expect(wordsWithoutMarks('a **b**', false)).toBe('a **b**');
  });
});

describe('the Bold and Italic buttons', () => {
  it('wrap the chosen words in marks, and the cursor\'s word when nothing is chosen', () => {
    expect(toggleMark('make it big', 8, 11, 'bold')).toEqual({ text: 'make it **big**', start: 10, end: 13 });
    expect(toggleMark('make it big', 8, 11, 'italic')).toEqual({ text: 'make it *big*', start: 9, end: 12 });
    expect(toggleMark('make it big', 9, 9, 'bold')).toEqual({ text: 'make it **big**', start: 11, end: 11 });
  });

  it('take the marks away when pressed again inside marked words', () => {
    expect(toggleMark('make it **big**', 10, 13, 'bold')).toEqual({ text: 'make it big', start: 8, end: 11 });
    expect(toggleMark('make it **big**', 11, 11, 'bold')).toEqual({ text: 'make it big', start: 9, end: 9 });
    expect(toggleMark('make it *big*', 9, 12, 'italic')).toEqual({ text: 'make it big', start: 8, end: 11 });
  });

  it('pressed at the end of bold words just typed, step out of the marks so the next words are plain (seen by hand, 13 Dec)', () => {
    // Bold on, "today", Bold off: the cursor leaves the marks and "today" stays bold.
    expect(toggleMark('Release **today**', 15, 15, 'bold')).toEqual({ text: 'Release **today**', start: 17, end: 17 });
    expect(toggleMark('a *b* c', 4, 4, 'italic')).toEqual({ text: 'a *b* c', start: 5, end: 5 });
    // Bold on and straight off again, with nothing typed: the empty marks go.
    expect(toggleMark('Release ****', 10, 10, 'bold')).toEqual({ text: 'Release ', start: 8, end: 8 });
  });

  it('pressed just outside bold words, go back into them instead of adding marks that never read (review, 13 Dec)', () => {
    // After the closing marks: back inside, so the next words are bold too; pressed again, out.
    expect(toggleMark('**hello** x', 9, 9, 'bold')).toEqual({ text: '**hello** x', start: 7, end: 7 });
    expect(toggleMark('x *hi*', 6, 6, 'italic')).toEqual({ text: 'x *hi*', start: 5, end: 5 });
    // Before the opening marks: inside, at the start of the words.
    expect(toggleMark('x **hello**', 2, 2, 'bold')).toEqual({ text: 'x **hello**', start: 4, end: 4 });
  });

  it('with the marked words chosen marks and all, take the marks away (review, 13 Dec)', () => {
    expect(toggleMark('*ab*', 0, 4, 'italic')).toEqual({ text: 'ab', start: 0, end: 2 });
    expect(toggleMark('x **ab** y', 2, 8, 'bold')).toEqual({ text: 'x ab y', start: 2, end: 4 });
  });

  it('wrap each line of a choice on its own, since a mark ends at a new line (review, 13 Dec)', () => {
    const made = toggleMark('one\ntwo', 0, 7, 'bold');
    expect(made).toEqual({ text: '**one**\n**two**', start: 2, end: 13 });
    expect(readMarks(made.text).text).toBe('one\ntwo');
    // An empty line between stays empty.
    expect(toggleMark('a\n\nb', 0, 4, 'italic').text).toBe('*a*\n\n*b*');
  });

  it('keep spaces at the edges of a choice outside the marks, so the marks still read', () => {
    expect(toggleMark('say it now', 3, 7, 'bold')).toEqual({ text: 'say **it** now', start: 6, end: 8 });
  });

  it('with nothing chosen and no word at the cursor, put an empty pair to type into', () => {
    expect(toggleMark('end ', 4, 4, 'bold')).toEqual({ text: 'end ****', start: 6, end: 6 });
  });

  it('italic inside bold adds a pair, and takes only its own away', () => {
    expect(toggleMark('**big day**', 2, 5, 'italic')).toEqual({ text: '***big* day**', start: 3, end: 6 });
    expect(toggleMark('***big* day**', 3, 6, 'italic')).toEqual({ text: '**big day**', start: 2, end: 5 });
  });
});
