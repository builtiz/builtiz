'use client';

import { findMention, readMarks, toggleMark, type MarkKind, type PostNetwork } from '@builtiz/connectors/rules';
import type { NameSuggestionGroup, TagSuggestion } from '@builtiz/contracts';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { LexicalTypeaheadMenuPlugin, MenuOption, type MenuTextMatch } from '@lexical/react/LexicalTypeaheadMenuPlugin';
import { useLexicalTextEntity } from '@lexical/react/useLexicalTextEntity';
import {
  $createLineBreakNode,
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isLineBreakNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  $createRangeSelection,
  COMMAND_PRIORITY_HIGH,
  KEY_DOWN_COMMAND,
  TextNode,
  type EditorConfig,
  type LexicalNode,
  type SerializedTextNode,
  type TextNode as TextNodeType,
} from 'lexical';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RULES } from '@builtiz/connectors/rules';
import { matchTags, nameQueryAt, namesFoundWords, nameSearcher, tagQueryAt } from '../lib/suggestions';

/**
 * The rich parts of the post editor's plain words (Register 13 Dec, 51): an @name marked where it is a real mention,
 * bold and italic shown where the words are formatted, the Bold and Italic keys, and the lists of people and tags.
 * What is saved stays plain text: these only mark what is typed, or type for the person.
 */

// ---------------------------------------------------------------------------------------------------------
// Places in the words
// ---------------------------------------------------------------------------------------------------------

/** Each text leaf with where it starts in the words as typed (a line break is one character). */
function $leaves(): Array<{ node: TextNodeType; start: number }> {
  const out: Array<{ node: TextNodeType; start: number }> = [];
  let at = 0;
  const walk = (node: LexicalNode) => {
    if ($isTextNode(node)) {
      out.push({ node, start: at });
      at += node.getTextContentSize();
    } else if ($isLineBreakNode(node)) at += 1;
    else if ($isElementNode(node)) for (const child of node.getChildren()) walk(child);
  };
  $getRoot()
    .getChildren()
    .forEach((block, index) => {
      if (index > 0) at += 2;
      walk(block);
    });
  return out;
}

/** The selection as places in the words as typed, or null when there is none in the words. */
function $selectionPlaces(): { start: number; end: number } | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection)) return null;
  const leaves = $leaves();
  const place = (key: string, offset: number, type: 'text' | 'element') => {
    if (type === 'text') {
      const leaf = leaves.find((one) => one.node.getKey() === key);
      return leaf ? leaf.start + offset : null;
    }
    // A point in an element: before its child at `offset`.
    const element = $getRoot().getChildren()[0];
    if (!element || !$isElementNode(element) || element.getKey() !== key) return null;
    let at = 0;
    element.getChildren().slice(0, offset).forEach((child) => (at += child.getTextContentSize()));
    return at;
  };
  const a = place(selection.anchor.key, selection.anchor.offset, selection.anchor.type);
  const f = place(selection.focus.key, selection.focus.offset, selection.focus.type);
  if (a === null || f === null) return null;
  return { start: Math.min(a, f), end: Math.max(a, f) };
}

/** Puts plain words into the editor (one paragraph, a line break per new line) with the selection at `start` to `end`. */
function $fillAndSelect(text: string, start: number, end: number): void {
  const paragraph = $createParagraphNode();
  const nodes: Array<{ node: TextNodeType; start: number }> = [];
  let at = 0;
  text.split('\n').forEach((line, index) => {
    if (index > 0) {
      paragraph.append($createLineBreakNode());
      at += 1;
    }
    if (line) {
      const node = $createTextNode(line);
      paragraph.append(node);
      nodes.push({ node, start: at });
      at += line.length;
    }
  });
  $getRoot().clear().append(paragraph);
  const pointAt = (place: number): { key: string; offset: number; type: 'text' | 'element' } => {
    const leaf = nodes.find((one) => place >= one.start && place <= one.start + one.node.getTextContentSize());
    if (leaf) return { key: leaf.node.getKey(), offset: place - leaf.start, type: 'text' };
    // An empty line: before the child that comes after the place.
    const children = paragraph.getChildren();
    let seen = 0;
    let index = 0;
    while (index < children.length && seen < place) {
      seen += children[index]!.getTextContentSize();
      index += 1;
    }
    return { key: paragraph.getKey(), offset: index, type: 'element' };
  };
  const selection = $createRangeSelection();
  const a = pointAt(start);
  const f = pointAt(end);
  selection.anchor.set(a.key, a.offset, a.type);
  selection.focus.set(f.key, f.offset, f.type);
  $setSelection(selection);
}

// ---------------------------------------------------------------------------------------------------------
// @names
// ---------------------------------------------------------------------------------------------------------

/** An @name the chosen networks make a real mention, marked as a link is. */
export class MentionNode extends TextNode {
  static override getType(): string {
    return 'mention';
  }
  static override clone(node: MentionNode): MentionNode {
    return new MentionNode(node.__text, node.__key);
  }
  static override importJSON(serialized: SerializedTextNode): MentionNode {
    return new MentionNode(serialized.text).updateFromJSON(serialized);
  }
  override createDOM(config: EditorConfig): HTMLElement {
    const element = super.createDOM(config);
    element.className = 'text-link';
    return element;
  }
  override canInsertTextBefore(): boolean {
    return false;
  }
  override isTextEntity(): true {
    return true;
  }
}

const $createMentionNode = (node: TextNodeType) => new MentionNode(node.getTextContent());

/** Marks the @names that at least one of `networks` makes a mention. */
export function MentionsPlugin({ networks }: { networks: readonly PostNetwork[] }) {
  const getMatch = useCallback((text: string) => findMention(networks, text), [networks]);
  useLexicalTextEntity(getMatch, MentionNode, $createMentionNode);
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Bold and italic
// ---------------------------------------------------------------------------------------------------------

const BOLD = 1;
const ITALIC = 2;
/** The marks themselves are shown grey: there, and plainly characters. */
const MARK_STYLE = 'color: var(--muted-foreground)';
const MARKS_TAG = 'marks';

/** What one stretch of the words should look like. */
type Look = { format: number; style: string };

function looksOf(text: string, on: boolean): (place: number) => Look {
  if (!on) return () => ({ format: 0, style: '' });
  const { marks, runs } = readMarks(text);
  return (place) => {
    if (marks.some((mark) => place >= mark.start && place < mark.end)) return { format: 0, style: MARK_STYLE };
    const run = runs.find((one) => place >= one.start && place < one.end);
    return { format: (run?.bold ? BOLD : 0) | (run?.italic ? ITALIC : 0), style: '' };
  };
}

/** Where the look changes inside one leaf, as offsets in it. */
function changesIn(leaf: { node: TextNodeType; start: number }, look: (place: number) => Look): number[] {
  const size = leaf.node.getTextContentSize();
  const cuts: number[] = [];
  let before = look(leaf.start);
  for (let offset = 1; offset < size; offset += 1) {
    const now = look(leaf.start + offset);
    if (now.format !== before.format || now.style !== before.style) cuts.push(offset);
    before = now;
  }
  return cuts;
}

/**
 * Shows bold, italic and the grey marks where `on` (the words are formatted, or go only to Discord, which reads the
 * marks itself). Done after each change, merged into the same Undo step, and only when something looks wrong, so it
 * never loops. Only plain text pieces are cut; a hashtag or an @name takes one look whole.
 */
export function MarksPlugin({ on }: { on: boolean }) {
  const [editor] = useLexicalComposerContext();
  useEffect(() => {
    const check = () => {
      const needed = editor.getEditorState().read(() => {
        const leaves = $leaves();
        const words = wordsNow();
        const look = looksOf(words, on);
        return leaves.some((leaf) => {
          const cuts = leaf.node.getType() === 'text' ? changesIn(leaf, look) : [];
          const first = look(leaf.start);
          return cuts.length > 0 || leaf.node.getFormat() !== first.format || leaf.node.getStyle() !== first.style;
        });
      });
      if (!needed) return;
      editor.update(
        () => {
          const look = looksOf(wordsNow(), on);
          for (const leaf of $leaves()) {
            const cuts = leaf.node.getType() === 'text' ? changesIn(leaf, look) : [];
            const pieces = cuts.length > 0 ? leaf.node.splitText(...cuts) : [leaf.node];
            let start = leaf.start;
            for (const piece of pieces) {
              const want = look(start);
              if (piece.getFormat() !== want.format) piece.setFormat(want.format);
              if (piece.getStyle() !== want.style) piece.setStyle(want.style);
              start += piece.getTextContentSize();
            }
          }
        },
        { tag: ['history-merge', MARKS_TAG] },
      );
    };
    check();
    return editor.registerUpdateListener(({ tags, dirtyLeaves, dirtyElements }) => {
      if (tags.has(MARKS_TAG) || (dirtyLeaves.size === 0 && dirtyElements.size === 0)) return;
      check();
    });
  }, [editor, on]);
  return null;
}

/** The words exactly as typed, read from the leaves (as lib/editor-text.ts does). Call inside a read or update. */
function wordsNow(): string {
  const leaves: string[] = [];
  const walk = (node: LexicalNode) => {
    if ($isTextNode(node)) leaves.push(node.getTextContent());
    else if ($isLineBreakNode(node)) leaves.push('\n');
    else if ($isElementNode(node)) for (const child of node.getChildren()) walk(child);
  };
  return $getRoot()
    .getChildren()
    .map((block) => {
      leaves.length = 0;
      walk(block);
      return leaves.join('');
    })
    .join('\n\n');
}

/** Wraps or unwraps the selection in marks of `kind`, keeping the selection on the same words. */
export function $toggleMark(kind: MarkKind): void {
  const places = $selectionPlaces();
  const words = wordsNow();
  const { start, end } = places ?? { start: words.length, end: words.length };
  const next = toggleMark(words, start, end, kind);
  $fillAndSelect(next.text, next.start, next.end);
}

/** Whether the cursor sits in bold or italic words, for the buttons' `aria-pressed`. Call inside a read. */
export function $marksAtCursor(): { bold: boolean; italic: boolean } {
  const places = $selectionPlaces();
  if (!places) return { bold: false, italic: false };
  const { runs } = readMarks(wordsNow());
  const at = (kind: 'bold' | 'italic') => runs.some((run) => run[kind] && places.start >= run.start && places.end <= run.end && (places.start < run.end || places.start === places.end));
  return { bold: at('bold'), italic: at('italic') };
}

/** Ctrl or Command with B or I, where the words take marks. Nothing else, and no Alt. */
export function MarkKeysPlugin({ onToggle }: { onToggle: (kind: MarkKind) => void }) {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerCommand(
        KEY_DOWN_COMMAND,
        (event: KeyboardEvent) => {
          if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return false;
          const key = event.key.toLowerCase();
          if (key !== 'b' && key !== 'i') return false;
          event.preventDefault();
          onToggle(key === 'b' ? 'bold' : 'italic');
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor, onToggle],
  );
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Lists of people and tags
// ---------------------------------------------------------------------------------------------------------

class Choice extends MenuOption {
  constructor(
    readonly insert: string,
    readonly label: string,
    readonly detail: string,
    readonly group: string | null,
  ) {
    super(`${group ?? ''} ${insert}`);
  }
}

const NETWORK_NAME = (network: NameSuggestionGroup['network']) => RULES[network].name;

/**
 * The list under the cursor. Its box is the typeahead's own `listbox` (the words name it with `aria-controls` and the
 * row with `aria-activedescendant`); this names it, groups people by network, and reads each row whole.
 */
function List({ container, label, options, selectedIndex, choose, highlight, empty }: { container: HTMLElement; label: string; options: Choice[]; selectedIndex: number | null; choose: (option: Choice) => void; highlight: (index: number) => void; empty: string | null }) {
  useEffect(() => container.setAttribute('aria-label', label), [container, label]);
  const groups: Array<{ name: string | null; items: Array<{ option: Choice; index: number }> }> = [];
  options.forEach((option, index) => {
    const last = groups.at(-1);
    if (last && last.name === option.group) last.items.push({ option, index });
    else groups.push({ name: option.group, items: [{ option, index }] });
  });
  return (
    <div className="z-50 mt-6 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-md border border-border bg-popover py-1 text-popover-foreground shadow-md">
      {empty ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">{empty}</p>
      ) : (
        <div>
          {groups.map((group) => (
            <div key={group.name ?? 'all'} role={group.name ? 'group' : undefined} aria-label={group.name ?? undefined}>
              {group.name && groups.length > 1 ? (
                <p aria-hidden="true" className="px-3 pt-2 pb-1 text-xs text-muted-foreground">
                  {group.name}
                </p>
              ) : null}
              {group.items.map(({ option, index }) => (
                <div
                  key={option.key}
                  id={`typeahead-item-${index}`}
                  role="option"
                  aria-selected={selectedIndex === index}
                  aria-label={option.detail ? `${option.label}, ${option.detail}` : option.label}
                  ref={(element) => option.setRefElement(element)}
                  tabIndex={-1}
                  className="flex min-h-9 cursor-pointer items-baseline gap-2 px-3 py-1.5 text-sm pointer-coarse:min-h-11 aria-selected:bg-accent aria-selected:text-accent-foreground"
                  onMouseEnter={() => highlight(index)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                >
                  <span className="truncate">{option.label}</span>
                  {option.detail ? <span className="truncate text-xs text-muted-foreground">{option.detail}</span> : null}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Replaces the letters typed (`@jo`, `#bu`) with the chosen words and a space, the cursor after it. */
function $insertChoice(node: TextNodeType | null, insert: string): void {
  if (!node) return;
  const next = $createTextNode(`${insert} `);
  node.replace(next);
  next.select();
}

/** The words typed before the cursor, as the typeahead gives them. */
const asMatch = (found: { query: string; replaces: string } | null, text: string): MenuTextMatch | null =>
  found ? { leadOffset: text.length - found.replaces.length, matchingString: found.query, replaceableString: found.replaces } : null;

/**
 * People after `@` and two letters: the chosen accounts' networks that can be searched (Bluesky, Mastodon), 300 ms
 * after the last key, at most one search a second. A search that fails or is slow shows nothing.
 */
export function NamesPlugin({ accounts, search, announce }: { accounts: ReadonlyArray<{ id: string }>; search: (query: string, ids: readonly string[]) => Promise<NameSuggestionGroup[]>; announce: (words: string) => void }) {
  const [editor] = useLexicalComposerContext();
  const [found, setFound] = useState<{ query: string; groups: NameSuggestionGroup[] } | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const ids = useMemo(() => accounts.map((account) => account.id), [accounts]);
  const searchRef = useRef(search);
  searchRef.current = search;
  const announceRef = useRef(announce);
  announceRef.current = announce;
  const searcher = useMemo(
    () =>
      nameSearcher(
        { search: (q, a) => searchRef.current(q, a), now: () => Date.now(), setTimer: (run, ms) => setTimeout(run, ms), clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>) },
        (q, groups) => {
          if (groups === null) return setFound(null);
          setFound({ query: q, groups });
          announceRef.current(namesFoundWords(groups, NETWORK_NAME));
        },
      ),
    [],
  );
  useEffect(() => () => searcher.stop(), [searcher]);
  const options = useMemo(
    () =>
      found && found.query === query
        ? found.groups.flatMap((group) => group.people.map((person) => new Choice(`@${person.handle}`, person.name || person.handle, `@${person.handle}`, NETWORK_NAME(group.network))))
        : [],
    [found, query],
  );
  const answeredEmpty = found !== null && found.query === query && options.length === 0;
  void editor;
  return (
    <LexicalTypeaheadMenuPlugin<Choice>
      triggerFn={(text) => asMatch(nameQueryAt(text), text)}
      onQueryChange={(next) => {
        setQuery(next);
        searcher.ask(next, ids);
      }}
      onClose={() => {
        setQuery(null);
        searcher.stop();
      }}
      options={options}
      onSelectOption={(option, node, close) => {
        editor.update(() => $insertChoice(node, option.insert));
        close();
      }}
      // Only a list on screen takes the arrows and Escape: while nothing shows, the keys stay the words'.
      {...(options.length > 0 || answeredEmpty
        ? {
            menuRenderFn: (anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
              anchor.current
                ? createPortal(
                    <List container={anchor.current} label="People" options={options} selectedIndex={selectedIndex} choose={selectOptionAndCleanUp} highlight={setHighlightedIndex} empty={answeredEmpty ? 'No one found' : null} />,
                    anchor.current,
                  )
                : null,
          }
        : {})}
    />
  );
}

/** The person's own earlier tags after `#` and one letter, most used first. No network is asked. */
export function TagsPlugin({ readTags }: { readTags: () => Promise<TagSuggestion[]> }) {
  const [editor] = useLexicalComposerContext();
  const [tags, setTags] = useState<TagSuggestion[] | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const asked = useRef(false);
  const options = useMemo(() => (tags && query ? matchTags(tags, query).map((one) => new Choice(`#${one.tag}`, `#${one.tag}`, '', null)) : []), [tags, query]);
  return (
    <LexicalTypeaheadMenuPlugin<Choice>
      triggerFn={(text) => asMatch(tagQueryAt(text), text)}
      onQueryChange={(next) => {
        setQuery(next);
        if (next !== null && !asked.current) {
          // Read once, on the first `#`: the list is filtered here as the person types.
          asked.current = true;
          readTags().then(setTags, () => setTags([]));
        }
      }}
      onClose={() => setQuery(null)}
      options={options}
      onSelectOption={(option, node, close) => {
        editor.update(() => $insertChoice(node, option.insert));
        close();
      }}
      {...(options.length > 0
        ? {
            menuRenderFn: (anchor, { selectedIndex, selectOptionAndCleanUp, setHighlightedIndex }) =>
              anchor.current ? createPortal(<List container={anchor.current} label="Your tags" options={options} selectedIndex={selectedIndex} choose={selectOptionAndCleanUp} highlight={setHighlightedIndex} empty={null} />, anchor.current) : null,
          }
        : {})}
    />
  );
}
