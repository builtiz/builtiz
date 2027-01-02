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
import type { MarkKind, PostNetwork } from '@builtiz/connectors/rules';
import type { NameSuggestionGroup, TagSuggestion } from '@builtiz/contracts';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { $plainText } from '../lib/editor-text';
import { $marksAtCursor, $toggleMark, MarkKeysPlugin, MarksPlugin, MentionNode, MentionsPlugin, NamesPlugin, TagsPlugin } from './editor-parts';

/**
 * Where a post's text is written, everywhere in the product. The text is
 * plain, and what is typed is what posts. What the editor adds is marking:
 * links, hashtags and @names are shown as a network will show them, and text
 * past `limit` is marked so the person sees what to cut. It grows with the text.
 * Where every network these words go to shows bold and italic (Telegram,
 * Discord), Bold and Italic type the marks `**` and `*` for the person, and the
 * editor shows them (Register 13 Dec, 51; components/editor-parts.tsx).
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
  text: { bold: 'font-semibold', italic: 'italic' },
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

/** Tells the tools line whether the cursor sits in bold or italic words, as it moves. */
function CursorMarksPlugin({ onCursor }: { onCursor: (at: { bold: boolean; italic: boolean }) => void }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    let last = '';
    return editor.registerUpdateListener(({ editorState }) => {
      const at = editorState.read(() => $marksAtCursor());
      const key = `${at.bold} ${at.italic}`;
      if (key === last) return;
      last = key;
      onCursor(at);
    });
  }, [editor, onCursor]);
  return null;
}

/** How the words take bold and italic, where they do. */
export interface EditorMarks {
  /** Bold and Italic are offered here (every network these words go to shows them). */
  offered: boolean;
  /** The marks are read in these words: they are formatted, or go only to a network that reads marks itself. */
  shown: boolean;
  /** Bold or Italic was pressed (the words become formatted). */
  onUse: () => void;
  /** The cursor moved into or out of bold or italic words. */
  onCursor: (at: { bold: boolean; italic: boolean }) => void;
}

/** Who the lists after `@` and `#` ask. */
export interface EditorSuggestions {
  /** The chosen accounts on networks whose people can be searched (Bluesky, Mastodon). */
  nameAccounts: ReadonlyArray<{ id: string }>;
  searchNames: (query: string, ids: readonly string[]) => Promise<NameSuggestionGroup[]>;
  readTags: () => Promise<TagSuggestion[]>;
}

/** What a tool beside the words can do to them: put text in at the cursor (an emoji), mark it, and give them the keyboard. */
export interface EditorHandle {
  insert(text: string): void;
  focus(): void;
  /** Bold or Italic: wraps the selection in marks, or takes them away. */
  toggle(kind: MarkKind): void;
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
      toggle(kind) {
        editor.update(() => $toggleMark(kind));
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

// The rich editor can finish loading after the writer has tabbed or clicked away
// from its temporary text box. Only take initial focus if no other control owns it.
function InitialDraftFocus() {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const root = editor.getRootElement();
    if (!root) return;
    const doc = root.ownerDocument;
    if (!doc.activeElement || doc.activeElement === doc.body) {
      editor.focus(undefined, { defaultSelection: 'rootEnd' });
    }
  }, [editor]);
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
  mentionNetworks = [],
  marks,
  suggestions,
}: {
  /** The text the editor starts with. To replace the text from outside, give the editor a new `key`. */
  initialText: string;
  onChange: (text: string) => void;
  /** Text past this many characters is marked. */
  limit: number;
  placeholder: string;
  labelledBy: string;
  describedBy?: string;
  autoFocus?: boolean | 'if-idle';
  /** Where the words' links are, by the network they go to alone (X's count); else links with `https://`. */
  linksOf?: LinkSpans | undefined;
  /** Filled with the ways a tool beside the words reaches them (the emoji button). */
  handle?: RefObject<EditorHandle | null>;
  /** The networks these words go to: an @name is marked where one of them makes it a mention. */
  mentionNetworks?: readonly PostNetwork[];
  marks?: EditorMarks | undefined;
  suggestions?: EditorSuggestions | undefined;
}) {
  /** One polite line for the lists' results, said once per search. */
  const [found, setFound] = useState('');
  const marksRef = useRef(marks);
  marksRef.current = marks;
  const onKeys = useCallback(
    (kind: MarkKind) => {
      if (!marksRef.current?.offered) return;
      marksRef.current.onUse();
      handle?.current?.toggle(kind);
    },
    [handle],
  );
  const onCursor = useCallback((at: { bold: boolean; italic: boolean }) => marksRef.current?.onCursor(at), []);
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
        nodes: [OverflowNode, HashtagNode, AutoLinkNode, MentionNode],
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
              className="draft-writing-area text-base leading-6 @min-compose-split/compose:text-title @min-compose-split/compose:leading-7 whitespace-pre-wrap focus:outline-hidden [overflow-wrap:anywhere]"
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
      {autoFocus === 'if-idle' ? <InitialDraftFocus /> : autoFocus ? <AutoFocusPlugin defaultSelection="rootEnd" /> : null}
      {handle ? <HandlePlugin handle={handle} /> : null}
      {mentionNetworks.length > 0 ? <MentionsPlugin networks={mentionNetworks} /> : null}
      <MarksPlugin on={marks?.shown ?? false} />
      {marks?.offered && handle ? <MarkKeysPlugin onToggle={onKeys} /> : null}
      {marks?.offered ? <CursorMarksPlugin onCursor={onCursor} /> : null}
      {suggestions && suggestions.nameAccounts.length > 0 ? <NamesPlugin accounts={suggestions.nameAccounts} search={suggestions.searchNames} announce={setFound} /> : null}
      {suggestions ? <TagsPlugin readTags={suggestions.readTags} /> : null}
      <span role="status" className="sr-only">
        {found}
      </span>
    </LexicalComposer>
  );
}
