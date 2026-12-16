'use client';

import { MEDIA_DESCRIPTION_MAX, type AttachedMedia } from '@builtiz/contracts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { descriptionCount, sheetTitle } from '../lib/draft-images';

/**
 * One image, large, with its description (docs/design-system.md, "Image sheet"). Describing every image is one go:
 * type, Enter, type, Enter. Enter moves to the next image (Shift with Enter makes a new line; an input method's own
 * Enter confirms its text first); on the last image it closes. "Move earlier" and "Move later" change the order
 * without a drag. From the right on a wide pane, from the foot on a phone.
 */
export function ImageSheet({
  media,
  openId,
  editable,
  phone,
  limit,
  onOpen,
  onClose,
  onDescribe,
  onMove,
}: {
  media: readonly AttachedMedia[];
  /** The image shown, or null while the sheet is closed. */
  openId: string | null;
  editable: boolean;
  phone: boolean;
  /** The shortest description limit among the networks that get the open image; null when none has one. */
  limit: number | null;
  onOpen: (id: string) => void;
  onClose: () => void;
  onDescribe: (id: string, description: string) => void;
  onMove: (id: string, to: number) => void;
}) {
  const fieldId = useId();
  const countId = useId();
  const enterId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const index = media.findIndex((image) => image.id === openId);
  const image = index >= 0 ? media[index]! : null;
  // The sheet keeps its last image while it fades out.
  const last = useRef<{ image: AttachedMedia; index: number; total: number } | null>(null);
  if (image) last.current = { image, index, total: media.length };
  const shown = last.current;

  // Each image opened puts the cursor in its description, at the end.
  useEffect(() => {
    if (!image || !editable) return;
    const box = field.current;
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    // Only when another image opens, never as its words are typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image?.id, editable]);

  // An image removed elsewhere (Undo of an add, another tab) closes its sheet.
  useEffect(() => {
    if (openId !== null && index < 0) onClose();
  }, [index, onClose, openId]);

  const go = (to: number) => {
    const next = media[to];
    if (next) onOpen(next.id);
  };
  const count = shown ? descriptionCount(shown.image.description, limit) : null;
  const first = !shown || shown.index === 0;
  const lastOne = !shown || shown.index === shown.total - 1;

  return (
    <Sheet open={image !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        title={shown ? sheetTitle(shown.index + 1, shown.total, shown.image.kind) : 'Image'}
        data-place
        className={phone ? 'h-[calc(100dvh-2.75rem)]' : 'sm:max-w-[520px]'}
        onOpenAutoFocus={(event) => {
          if (!editable) return;
          event.preventDefault();
          field.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // Back to the image's tile.
          const tile = shown ? document.querySelector<HTMLElement>(`[data-tile-button="${shown.image.id}"]`) : null;
          if (!tile) return;
          event.preventDefault();
          tile.focus();
        }}
      >
        {shown ? (
          <div className="flex flex-col gap-3 px-1.5 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="icon" aria-label="Earlier image" title="Earlier image" aria-disabled={first} className="pointer-coarse:size-11 aria-disabled:opacity-40" onClick={() => go(shown.index - 1)}>
                <ChevronLeft aria-hidden="true" />
              </Button>
              <Button variant="secondary" size="icon" aria-label="Later image" title="Later image" aria-disabled={lastOne} className="pointer-coarse:size-11 aria-disabled:opacity-40" onClick={() => go(shown.index + 1)}>
                <ChevronRight aria-hidden="true" />
              </Button>
              {editable && shown.total > 1 ? (
                <span className="ml-auto flex gap-2">
                  <Button variant="secondary" size="sm" aria-disabled={first} className="pointer-coarse:h-11 aria-disabled:opacity-40" onClick={() => (first ? undefined : onMove(shown.image.id, shown.index - 1))}>
                    Move earlier
                  </Button>
                  <Button variant="secondary" size="sm" aria-disabled={lastOne} className="pointer-coarse:h-11 aria-disabled:opacity-40" onClick={() => (lastOne ? undefined : onMove(shown.image.id, shown.index + 1))}>
                    Move later
                  </Button>
                </span>
              ) : null}
            </div>
            <div className="flex max-h-[45dvh] min-h-32 items-center justify-center overflow-hidden rounded-lg border bg-muted">
              {shown.image.kind === 'video' ? (
                <video key={shown.image.id} src={shown.image.url} controls playsInline preload="metadata" aria-label={sheetTitle(shown.index + 1, shown.total, 'video')} className="max-h-[45dvh] max-w-full object-contain" />
              ) : (
                <img src={shown.image.url} alt={shown.image.description.trim() === '' ? `Image ${shown.index + 1}, no description` : shown.image.description} className="max-h-[45dvh] max-w-full object-contain" />
              )}
            </div>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <label htmlFor={fieldId} className="text-body font-semibold">
                  Description
                </label>
                {editable && count ? (
                  <span id={countId} className={`text-xs tabular-nums ${count.over ? 'font-medium text-not-posted-foreground' : 'text-muted-foreground'}`}>
                    {count.words}
                  </span>
                ) : null}
              </div>
              {editable ? (
                <>
                  <textarea
                    ref={field}
                    id={fieldId}
                    rows={4}
                    maxLength={MEDIA_DESCRIPTION_MAX}
                    value={shown.image.description}
                    aria-describedby={`${countId} ${enterId}`}
                    placeholder={`Say what the ${shown.image.kind === 'video' ? 'video' : 'image'} shows, for people who can't see it.`}
                    onChange={(event) => onDescribe(shown.image.id, event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      if (lastOne) onClose();
                      else go(shown.index + 1);
                    }}
                    className="min-h-24 resize-y rounded-lg border border-input-edge bg-card px-3 py-2 text-body placeholder:text-muted-foreground"
                  />
                  <p id={enterId} className="text-xs text-muted-foreground">{lastOne ? 'Enter closes this. Shift with Enter makes a new line.' : `Enter goes to the next ${media[shown.index + 1]?.kind === 'video' ? 'video' : 'image'}. Shift with Enter makes a new line.`}</p>
                </>
              ) : (
                <p className="whitespace-pre-wrap text-body [overflow-wrap:anywhere]">{shown.image.description.trim() === '' ? <span className="text-muted-foreground">No description.</span> : shown.image.description}</p>
              )}
            </div>
            {editable ? (
              <div className="flex justify-end">
                <Button variant="secondary" className="pointer-coarse:h-11" onClick={() => (lastOne ? onClose() : go(shown.index + 1))}>
                  {lastOne ? 'Done' : media[shown.index + 1]?.kind === 'video' ? 'Next video' : 'Next image'}
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
