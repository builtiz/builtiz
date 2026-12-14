'use client';

import { HashtagNode } from '@lexical/hashtag';
import { AutoLinkNode } from '@lexical/link';
import { OverflowNode } from '@lexical/overflow';
import { AutoFocusPlugin } from '@lexical/react/LexicalAutoFocusPlugin';
import { AutoLinkPlugin, createLinkMatcherWithRegExp } from '@lexical/react/LexicalAutoLinkPlugin';
import { CharacterLimitPlugin } from '@lexical/react/LexicalCharacterLimitPlugin';
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HashtagPlugin } from '@lexical/react/LexicalHashtagPlugin';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { OnChangePlugin } from '@lexical/react/LexicalOnChangePlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { $createLineBreakNode, $createParagraphNode, $createTextNode, $getRoot, $getSelection, $isRangeSelection, type EditorState } from 'lexical';
import { useCallback, useEffect, useMemo, type RefObject } from 'react';
import { $plainText } from '../lib/editor-text';

/**
 * Where a post's text is written, everywhere in the product. The text is
 * plain: X, LinkedIn and Bluesky take no bold or italic, so the editor offers
 * none, and what is typed is what posts. What the editor adds is marking:
 * links and hashtags are shown as a network will show them, and text past
 * `limit` is marked so the person sees what to cut. It grows with the text.
 */

const LINK = /https?:\/\/[^\s<>]+[^\s<>.,;:!?)\]'"]/;
const MATCHERS = [createLinkMatcherWithRegExp(LINK, (text) => text)];

type LinkSpans = (text: string) => Array<{ start: number; end: number }>;

/** A network's own link finder as the editor's matcher: X marks `builtiz.com` and `README.md` as it counts them. */
function matchersFor(linksOf: LinkSpans) {
  return [
    (text: string) => {
      const first = linksOf(text)[0];
      if (!first) return null;
      const link = text.slice(first.start, first.end);
      // A link written without a scheme gets one, so a screen reader's list of links holds a real address.
      return { index: first.start, length: link.length, text: link, url: /^https?:\/\//i.test(link) ? link : `https://${link}` };
    },
  ];
}

const THEME = {
  paragraph: 'm-0',
  hashtag: 'text-link',
  link: 'text-link underline underline-offset-2 pointer-events-none',
  // Text past the limit.
  // A dotted underline marks it, so colour never speaks alone (never wavy: that is the browser's spelling mark). The
  // part of a link past the limit is cut out of the link, so it takes the same mark.
  characterLimit: 'rounded-xs bg-not-posted text-not-posted-foreground underline decoration-dotted decoration-not-posted-foreground decoration-2 underline-offset-4',
};

/** Puts plain text into the editor as one paragraph, with a line break for each new line. */
function fill(text: string): void {
  const paragraph = $createParagraphNode();
  text.split('\n').forEach((line, index) => {
    if (index > 0) paragraph.append($createLineBreakNode());
    if (line) paragraph.append($createTextNode(line));
  });
  $getRoot().clear().append(paragraph);
}

const hidden = () => <></>;

/** What a tool beside the words can do to them: put text in at the cursor (an emoji), and give them the keyboard. */
export interface EditorHandle {
  insert(text: string): void;
  focus(): void;
}

/** Fills `handle` while the editor is on the page. The cursor's place is kept while a picker has the keyboard. */
function HandlePlugin({ handle }: { handle: RefObject<EditorHandle | null> }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const mine: EditorHandle = {
      insert(text) {
        editor.update(() => {
          let selection = $getSelection();
          if (!$isRangeSelection(selection)) {
            $getRoot().selectEnd();
            selection = $getSelection();
          }
          if ($isRangeSelection(selection)) selection.insertText(text);
        });
      },
      focus() {
        editor.focus();
      },
    };
    handle.current = mine;
    return () => {
      if (handle.current === mine) handle.current = null;
    };
  }, [editor, handle]);
  return null;
}

export function PostEditor({
  initialText,
  onChange,
  limit,
  placeholder,
  labelledBy,
  describedBy,
  autoFocus = false,
  linksOf,
  handle,
}: {
  /** The text the editor starts with. To replace the text from outside, give the editor a new `key`. */
  initialText: string;
  onChange: (text: string) => void;
  /** Text past this many characters is marked. */
  limit: number;
  placeholder: string;
  labelledBy: string;
  describedBy?: string;
  autoFocus?: boolean;
  /** Where the words' links are, by the network they go to alone (X's count); else links with `https://`. */
  linksOf?: LinkSpans | undefined;
  /** Filled with the ways a tool beside the words reaches them (the emoji button). */
  handle?: RefObject<EditorHandle | null>;
}) {
  const matchers = useMemo(() => (linksOf ? matchersFor(linksOf) : MATCHERS), [linksOf]);
  const report = useCallback(
    (state: EditorState) => {
      // The text exactly as typed, new lines included, also when words past a limit are marked (lib/editor-text.ts).
      state.read(() => onChange($plainText()));
    },
    [onChange],
  );
  return (
    <LexicalComposer
      initialConfig={{
        namespace: 'post',
        nodes: [OverflowNode, HashtagNode, AutoLinkNode],
        theme: THEME,
        editorState: () => fill(initialText),
        onError: (error) => {
          throw error;
        },
      }}
    >
      {/* No box: the text sits on the page, as in the best writing tools. The caret shows where typing goes. */}
      <div className="relative">
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              aria-labelledby={labelledBy}
              aria-multiline="true"
              aria-describedby={describedBy}
              aria-placeholder={placeholder}
              placeholder={
                <div aria-hidden="true" className="pointer-events-none absolute top-0 left-0 text-base leading-6 @min-compose-split/compose:text-title @min-compose-split/compose:leading-7 text-muted-foreground">
                  {placeholder}
                </div>
              }
              className="min-h-48 text-base leading-6 @min-compose-split/compose:text-title @min-compose-split/compose:leading-7 whitespace-pre-wrap outline-none [overflow-wrap:anywhere]"
            />
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <HistoryPlugin />
      <OnChangePlugin onChange={report} ignoreSelectionChange />
      <HashtagPlugin />
      <AutoLinkPlugin matchers={matchers} />
      {/* Marks the text past the limit. The count itself is shown by the screen. */}
      <CharacterLimitPlugin charset="UTF-16" maxLength={limit} renderer={hidden} />
      {/* The cursor goes after the last character, so typing carries on where the person was. */}
      {autoFocus ? <AutoFocusPlugin defaultSelection="rootEnd" /> : null}
      {handle ? <HandlePlugin handle={handle} /> : null}
    </LexicalComposer>
  );
}
