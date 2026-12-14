'use client';

import { EmojiPicker } from 'frimousse';
import { useEffect } from 'react';
import { EMOJI_DATA_URL, type SkinTone } from '../lib/emoji';

/**
 * The emoji picker (`frimousse`, MIT): search by name, the arrow keys to move, Enter to choose. It has no styles of
 * its own, so it takes Builtiz's tokens. This file loads on the first press of "Emoji", not with the composer.
 */
export default function EmojiPanel({ skinTone, onSkinTone, onChoose }: { skinTone: SkinTone; onSkinTone: (tone: SkinTone) => void; onChoose: (emoji: string) => void }) {
  return (
    <EmojiPicker.Root onEmojiSelect={({ emoji }) => onChoose(emoji)} emojibaseUrl={EMOJI_DATA_URL} locale="en" skinTone={skinTone} columns={8} className="isolate flex h-80 w-full flex-col">
      <div className="flex items-center gap-2 px-2 pt-2">
        <EmojiPicker.Search
          autoFocus
          aria-label="Search emoji"
          placeholder="Search emoji"
          className="h-8 min-w-0 flex-1 appearance-none rounded-lg border border-input-edge bg-card px-2.5 text-body outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
        <EmojiPicker.SkinToneSelector aria-label="Change skin tone" title="Change skin tone" className="flex size-8 flex-none items-center justify-center rounded-lg text-lg outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring" />
        <EmojiPicker.SkinTone>{({ skinTone: now }) => <Remember tone={now} onTone={onSkinTone} />}</EmojiPicker.SkinTone>
      </div>
      <EmojiPicker.Viewport className="relative mt-2 min-h-0 flex-1 outline-none">
        <EmojiPicker.Loading className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">Loading emoji…</EmojiPicker.Loading>
        <EmojiPicker.Empty className="absolute inset-0 flex items-center justify-center px-4 text-center text-xs text-muted-foreground">{({ search }) => `No emoji is named "${search}".`}</EmojiPicker.Empty>
        <EmojiPicker.List
          className="pb-2 select-none"
          components={{
            CategoryHeader: ({ category, ...props }) => (
              <div className="bg-popover px-3 pt-2 pb-1 text-xs font-semibold text-ink-secondary" {...props}>
                {category.label}
              </div>
            ),
            Row: ({ children, ...props }) => (
              <div className="scroll-my-1 px-2" {...props}>
                {children}
              </div>
            ),
            Emoji: ({ emoji, ...props }) => (
              <button className="flex size-8 items-center justify-center rounded-md text-lg data-[active]:bg-muted" {...props}>
                {emoji.emoji}
              </button>
            ),
          }}
        />
      </EmojiPicker.Viewport>
      <EmojiPicker.ActiveEmoji>
        {({ emoji }) => (
          <p aria-hidden="true" className="flex h-8 flex-none items-center gap-2 truncate border-t px-3 text-xs text-ink-secondary">
            {emoji ? (
              <>
                <span className="text-base">{emoji.emoji}</span>
                <span className="truncate">{emoji.label}</span>
              </>
            ) : (
              'Choose an emoji'
            )}
          </p>
        )}
      </EmojiPicker.ActiveEmoji>
    </EmojiPicker.Root>
  );
}

/** Tells the composer the skin tone the picker is on, so it is the one next time. */
function Remember({ tone, onTone }: { tone: SkinTone; onTone: (tone: SkinTone) => void }) {
  useEffect(() => onTone(tone), [tone, onTone]);
  return null;
}
