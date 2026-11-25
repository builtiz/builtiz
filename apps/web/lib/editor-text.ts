import { $getRoot, $isElementNode, $isLineBreakNode, $isTextNode, type LexicalNode } from 'lexical';

/**
 * The words in the editor exactly as typed. Lexical's own `getTextContent` puts a blank line after any block
 * element that is not last, and the mark past a network's limit (`OverflowNode`) is one: words over the limit
 * followed by a link gained "\n\n" before the link, which was then saved and posted. This reads the leaves instead:
 * text as it is, a line break as "\n". Call inside `editorState.read` or `editor.update`.
 */
export function $plainText(): string {
  const parts: string[] = [];
  const walk = (node: LexicalNode) => {
    if ($isTextNode(node)) parts.push(node.getTextContent());
    else if ($isLineBreakNode(node)) parts.push('\n');
    else if ($isElementNode(node)) for (const child of node.getChildren()) walk(child);
  };
  // Plain text is one paragraph; should there ever be more, they are kept apart as Lexical keeps them.
  return $getRoot()
    .getChildren()
    .map((block) => {
      parts.length = 0;
      walk(block);
      return parts.join('');
    })
    .join('\n\n');
}
