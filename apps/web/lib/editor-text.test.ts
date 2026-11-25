import { $createAutoLinkNode, AutoLinkNode } from '@lexical/link';
import { $createOverflowNode, OverflowNode } from '@lexical/overflow';
import { $createLineBreakNode, $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import { describe, expect, it } from 'vitest';
import { $plainText } from './editor-text';

const URL = 'https://example.com/x';

function read(build: () => void): string {
  const editor = createEditor({ nodes: [OverflowNode, AutoLinkNode], onError: (error) => { throw error; } });
  editor.update(build, { discrete: true });
  return editor.getEditorState().read($plainText);
}

const link = () => $createAutoLinkNode(URL).append($createTextNode(URL));

describe('the words in the editor', () => {
  it('are the words as typed when the words past a limit are followed by a link: no blank line is added', () => {
    const text = read(() => {
      const over = $createOverflowNode().append($createTextNode(`${'a'.repeat(50)} `));
      $getRoot().clear().append($createParagraphNode().append($createTextNode('a'.repeat(300)), over, link(), $createTextNode(' more')));
    });
    expect(text).toBe(`${'a'.repeat(350)} ${URL} more`);
  });

  it('keep each line break as one new line', () => {
    const text = read(() => {
      $getRoot().clear().append($createParagraphNode().append($createTextNode('one'), $createLineBreakNode(), $createLineBreakNode(), $createTextNode('two'), $createLineBreakNode(), link()));
    });
    expect(text).toBe(`one\n\ntwo\n${URL}`);
  });
});
