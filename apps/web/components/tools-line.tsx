'use client';

import { Bold, ImagePlus, Italic, Smile } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { keptSkinTone, skinToneKey, type SkinTone } from '../lib/emoji';

import { MediaReuse, type MediaReuseOptions } from './media-reuse';

const EmojiPanel = lazy(() => import('./emoji-picker'));

/**
 * The one quiet line of tools under the words and their images (docs/design-system.md, "Tools line"): "Add image"
 * and "Emoji". Later tools add a button here, never a layout. "Emoji" is not shown where the pointer is a finger: a
 * phone's keyboard has its own. The picker's code loads on the first press.
 *
 * A toolbar is one keyboard stop: Tab reaches the tool used last, the arrow keys, Home and End move between them.
 */
type Tool = 'add' | 'reuse' | 'emoji' | 'bold' | 'italic';
const TOOL_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'Home', 'End']);

export function ToolsLine({
  phone,
  owner,
  canAdd,
  videos = false,
  full,
  reuse,
  onAdd,
  onEmoji,
  onEmojiClosed,
  marks = null,
  onMark,
}: {
  phone: boolean;
  /** The account the skin tone is remembered for. */
  owner: string | null;
  /** False where this copy of Builtiz stores no images: the button is not shown. */
  canAdd: boolean;
  /** This copy of Builtiz takes videos too: the button says so. */
  videos?: boolean;
  /** Said in place of nothing when the post holds no more: "10 of 10 images". */
  full: string | null;
  reuse?: MediaReuseOptions;
  onAdd: () => void;
  onEmoji: (emoji: string) => void;
  /** The picker closed: the keyboard goes back to the words. */
  onEmojiClosed: () => void;
  /** Where every network these words go to shows bold and italic: whether the cursor is in each. Null: not offered. */
  marks?: { bold: boolean; italic: boolean } | null;
  onMark?: (kind: 'bold' | 'italic') => void;
}) {
  const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const [open, setOpen] = useState(false);
  const [tone, setTone] = useState<SkinTone>('none');
  const bar = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState<Tool>('add');
  /** The tools a person can reach now: shown, in their order (Emoji is not shown where the pointer is a finger). */
  const shown = () => [...(bar.current?.querySelectorAll<HTMLElement>('[data-tool]') ?? [])].filter((tool) => tool.getClientRects().length > 0);
  // The stop is always a tool that is there: after Bold and Italic leave, or where Emoji is not shown.
  useEffect(() => {
    const ensureStop = () => {
      const tools = shown();
      if (tools.length > 0 && !tools.some((tool) => tool.dataset.tool === current)) setCurrent(tools[0]!.dataset.tool as Tool);
    };
    // A change of pointer can hide Emoji without resizing the composer.
    const pointer = window.matchMedia('(pointer: coarse)');
    pointer.addEventListener('change', ensureStop);
    ensureStop();
    return () => pointer.removeEventListener('change', ensureStop);
  }, [current, canAdd, phone, marks, onMark, reuse?.room]);
  const stop = (tool: Tool) => ({ 'data-tool': tool, tabIndex: current === tool ? 0 : -1, onFocus: () => setCurrent(tool) });
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!TOOL_KEYS.has(event.key)) return;
    const tools = shown();
    const at = tools.findIndex((tool) => tool === document.activeElement);
    if (at < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tools.length - 1 : (at + (event.key === 'ArrowRight' ? 1 : -1) + tools.length) % tools.length;
    tools[next]!.focus();
  };
  const remember = useCallback(
    (next: SkinTone) => {
      setTone(next);
      try {
        if (owner) window.localStorage.setItem(skinToneKey(owner), next);
      } catch {
        // A browser that keeps nothing: the tone lasts while the page is open.
      }
    },
    [owner],
  );
  return (
    <div ref={bar} role="toolbar" aria-label="Add to the words" onKeyDown={onKeyDown} className="mt-3 -ml-2 flex items-center gap-1 text-ink-secondary">
      {canAdd ? (
        <Button {...stop('add')} variant="ghost" size="sm" aria-disabled={full !== null} title={full ?? undefined} className="text-body text-ink-secondary pointer-coarse:h-11 aria-disabled:opacity-50" onClick={() => (full === null ? onAdd() : undefined)}>
          <ImagePlus aria-hidden="true" />
          <span className={phone ? 'sr-only' : ''}>{videos ? 'Add image or video' : 'Add image'}</span>
        </Button>
      ) : null}
      {canAdd && reuse && owner ? <MediaReuse key={owner + ':' + (reuse.draftId ?? 'new')} owner={owner} phone={phone} videos={videos} options={reuse} trigger={stop('reuse')} /> : null}
      <Popover
        open={open}
        onOpenChange={(next) => {
          if (next) {
            try {
              if (owner) setTone(keptSkinTone(window.localStorage.getItem(skinToneKey(owner))));
            } catch {
              // Nothing kept: the default tone.
            }
          }
          setOpen(next);
        }}
      >
        <PopoverTrigger asChild>
          <Button {...stop('emoji')} variant="ghost" size="sm" className="text-body text-ink-secondary pointer-coarse:hidden" aria-label="Emoji" title="Emoji">
            <Smile aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          className="w-[304px] p-0"
          onCloseAutoFocus={(event) => {
            // The cursor stays in the words, where the emoji went.
            event.preventDefault();
            onEmojiClosed();
          }}
        >
          <Suspense fallback={<p className="flex h-80 items-center justify-center text-xs text-muted-foreground">Loading emoji…</p>}>
            <EmojiPanel
              skinTone={tone}
              onSkinTone={remember}
              onChoose={(emoji) => {
                onEmoji(emoji);
                setOpen(false);
              }}
            />
          </Suspense>
        </PopoverContent>
      </Popover>
      {marks && onMark ? (
        <>
          {/* Pressed while the cursor is in marked words; pressing again takes the marks away. The words keep the keyboard. */}
          <Button
            variant="ghost"
            size="sm"
            className="text-body text-ink-secondary pointer-coarse:h-11 aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            {...stop('bold')}
            aria-label="Bold"
            aria-pressed={marks.bold}
            aria-keyshortcuts="Control+B Meta+B"
            title={mac ? 'Bold (⌘B)' : 'Bold (Ctrl B)'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onMark('bold')}
          >
            <Bold aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-body text-ink-secondary pointer-coarse:h-11 aria-pressed:bg-accent aria-pressed:text-accent-foreground"
            {...stop('italic')}
            aria-label="Italic"
            aria-pressed={marks.italic}
            aria-keyshortcuts="Control+I Meta+I"
            title={mac ? 'Italic (⌘I)' : 'Italic (Ctrl I)'}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onMark('italic')}
          >
            <Italic aria-hidden="true" />
          </Button>
        </>
      ) : null}
      {full ? <span className="ml-1 text-xs text-muted-foreground">{full}</span> : null}
    </div>
  );
}
