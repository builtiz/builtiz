'use client';

import { RULES } from '@builtiz/connectors/rules';
import type { AttachedMedia, SocialNetwork } from '@builtiz/contracts';
import { Check, Plus, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Notice } from './notice';
import { movedSaid, notOn, pickedUpSaid, putBackSaid, smallPicture, tickName, tileName } from '../lib/draft-images';
import { tileSaid, type Upload } from '../lib/image-uploads';
import { createPointerDrag } from '../lib/pointer-drag';

/**
 * The post's images, right under the words, in the order they post (docs/design-system.md, "Media strip").
 *
 * In the shared words a tile opens its image (Enter or a press), is picked up and moved (Space, the arrows, Space;
 * or a drag with a mouse), and is removed (the ×, or Delete). In a network's tab each tile is a tick instead: what
 * that network posts. Space never means two things in one place. The rules are plain code (lib/draft-images.ts).
 */
export function MediaStrip({
  media,
  uploads,
  editable,
  phone,
  network = null,
  going,
  canTick = false,
  room,
  videos = false,
  onAdd,
  onOpen,
  onRemove,
  onMove,
  onTick,
  onRetry,
  onDismiss,
  say,
}: {
  media: readonly AttachedMedia[];
  uploads: readonly Upload[];
  /** False on a post that went out: the images are shown, nothing changes. */
  editable: boolean;
  /** The phone layout: one row that scrolls sideways, smaller tiles, Add first. */
  phone: boolean;
  /** The network whose tab is open: each tile is a tick. Null in the shared words. */
  network?: SocialNetwork | null;
  /** The images the open network posts. */
  going?: ReadonlySet<string>;
  /** Whether one more image can be ticked for the open network. */
  canTick?: boolean;
  room: number;
  /** This copy of Builtiz takes videos too: Add says so. */
  videos?: boolean;
  onAdd: () => void;
  onOpen: (id: string) => void;
  onRemove: (id: string) => void;
  onMove: (id: string, to: number, quiet?: boolean) => void;
  onTick: (id: string, on: boolean) => void;
  onRetry: (key: string) => void;
  onDismiss: (key: string) => void;
  say: (words: string) => void;
}) {
  const hintId = useId();
  const fullId = useId();
  const group = useRef<HTMLDivElement>(null);
  /** The tile that Tab reaches: the last one the keyboard was on. */
  const [current, setCurrent] = useState<string | null>(null);
  /** The tile picked up with Space, and the place it came from. */
  const [picked, setPicked] = useState<{ id: string; from: number } | null>(null);
  /** A drag with the mouse: the tile dragged and the one under the pointer. */
  const [dragged, setDragged] = useState<{ id: string | null; over: string | null }>({ id: null, over: null });
  const drag = useMemo(() => createPointerDrag<string>((state) => setDragged({ id: state.item, over: state.over })), []);
  const ticks = network !== null;
  const moves = editable && !ticks && media.length > 1;
  const shown = uploads.filter((upload) => upload.state !== 'refused');
  const refused = uploads.filter((upload) => upload.state === 'refused');
  const rove = current && media.some((image) => image.id === current) ? current : (media[0]?.id ?? 'add');

  // A moved tile keeps the keyboard: the browser may drop focus from an element that changes place.
  const keep = useRef<string | null>(null);
  useEffect(() => {
    const id = keep.current;
    if (!id) return;
    keep.current = null;
    const tile = group.current?.querySelector<HTMLElement>(`[data-tile-button="${id}"]`);
    if (tile && document.activeElement !== tile) tile.focus();
  });

  const focusTile = (id: string) => group.current?.querySelector<HTMLElement>(`[data-tile-button="${id}"]`)?.focus();
  const order = [...media.map((image) => image.id), ...(editable && !ticks && room > 0 ? ['add'] : [])];
  const step = (id: string, by: number) => {
    const next = order[order.indexOf(id) + by];
    if (next) focusTile(next);
  };

  const drop = (quietly = false) => {
    if (!picked) return;
    const now = media.findIndex((image) => image.id === picked.id);
    if (!quietly && now >= 0 && now !== picked.from) say(movedSaid(picked.from + 1, now + 1, media.length, media[now]!.kind));
    setPicked(null);
  };

  if (media.length === 0 && uploads.length === 0) return null;

  // On a touch screen a tile is 96 px, so its 44 px × keeps to the corner and a tap on the middle opens the image.
  const tile = phone ? 'size-[72px] pointer-coarse:size-24' : 'size-[88px] pointer-coarse:size-24';
  const images = ticks ? RULES[network].images : undefined;
  // Ticked as many as the network takes: the others cannot be ticked, and what to do is written under the strip (the
  // composer's line under it already says how many the network takes).
  const full = ticks && editable && !canTick && images !== undefined && media.some((image) => !going?.has(image.id)) ? 'Untick one to choose another.' : null;
  const addTile =
    editable && !ticks && room > 0 ? (
      <button
        key="add"
        type="button"
        data-tile-button="add"
        tabIndex={rove === 'add' ? 0 : -1}
        aria-label={videos ? 'Add image or video' : 'Add image'}
        onClick={onAdd}
        onFocus={() => setCurrent('add')}
        onKeyDown={(event) => {
          if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') step('add', -1);
          else return;
          event.preventDefault();
        }}
        className={`flex flex-none items-center justify-center rounded-lg border border-dashed border-input-edge text-ink-secondary hover:bg-muted hover:text-foreground active:bg-accent ${tile}`}
      >
        <Plus aria-hidden="true" className="size-5" />
      </button>
    ) : null;

  return (
    <div className="mt-4 flex flex-col gap-2" data-media-strip>
      <span id={hintId} className="sr-only">
        {ticks
          ? `Tick the images ${RULES[network].name} posts.`
          : editable
            ? `The arrow keys move between ${videos ? 'images and videos' : 'images'}. Enter opens one. Space picks one up to move it. Delete removes it.`
            : 'Enter opens an image.'}
      </span>
      <div
        ref={group}
        role="group"
        aria-label={ticks ? `${videos ? 'Images and videos' : 'Images'} on ${RULES[network].name}` : videos ? 'Images and videos' : 'Images'}
        aria-describedby={hintId}
        // Room inside the scroller for the focus outline, which sits 4 px outside a tile.
        className={phone ? '-m-1 flex gap-2 overflow-x-auto p-1 pb-2' : 'flex flex-wrap gap-2'}
        onBlur={(event) => {
          // The keyboard left the strip with a tile picked up: it stays where it was put.
          if (picked && !event.currentTarget.contains(event.relatedTarget as Node | null) && !keep.current) drop();
        }}
        onPointerMove={(event) => {
          if (!moves) return;
          const under = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)?.closest<HTMLElement>('[data-tile]')?.dataset.tile ?? null;
          drag.move(event.clientX, event.clientY, under);
        }}
        onPointerUp={() => {
          const dropped = drag.release();
          if (!dropped?.place || dropped.place === dropped.item) return;
          const from = media.findIndex((image) => image.id === dropped.item);
          const to = media.findIndex((image) => image.id === dropped.place);
          if (from >= 0 && to >= 0) onMove(dropped.item, to);
        }}
        onPointerCancel={() => drag.cancel()}
        onPointerLeave={(event) => {
          if (event.buttons === 0) drag.cancel();
        }}
      >
        {phone ? addTile : null}
        {media.map((image, index) => {
          const position = index + 1;
          const goes = !ticks || (going?.has(image.id) ?? false);
          const lifted = picked?.id === image.id || dragged.id === image.id;
          const over = dragged.id !== null && dragged.over === image.id && dragged.id !== image.id;
          const described = image.description.trim() !== '';
          return (
            <div
              key={image.id}
              data-tile={image.id}
              className={`group/tile relative flex-none rounded-lg bg-muted ${tile} ${lifted ? 'z-10 shadow-card ring-2 ring-ring' : over ? 'ring-2 ring-foreground' : 'ring-1 ring-input-edge hover:ring-ink-secondary has-[[data-tile-button]:active]:ring-foreground'}`}
            >
              {ticks ? (
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={goes}
                  aria-label={tickName(position, network, image.kind)}
                  aria-disabled={!editable || (!goes && !canTick)}
                  data-tile-button={image.id}
                  onClick={() => {
                    if (!editable || (!goes && !canTick)) return;
                    onTick(image.id, !goes);
                  }}
                  aria-describedby={!goes && full ? fullId : undefined}
                  className="absolute inset-0 overflow-hidden rounded-lg aria-disabled:cursor-not-allowed"
                >
                  <Thumb media={image} className={goes ? '' : 'opacity-35'} lengthAt="right" />
                  <span
                    aria-hidden="true"
                    className={`absolute top-1 left-1 flex size-5 items-center justify-center rounded-md border ${goes ? 'border-foreground bg-foreground text-card' : 'border-input-edge bg-card'}`}
                  >
                    {goes ? <Check className="size-3.5" /> : null}
                  </span>
                  {goes ? null : (
                    <span aria-hidden="true" className="absolute inset-x-0 bottom-0 bg-card/90 px-1 py-0.5 text-center text-xs leading-4 text-ink-secondary">
                      {notOn(network)}
                    </span>
                  )}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-tile-button={image.id}
                    tabIndex={rove === image.id ? 0 : -1}
                    aria-label={tileName(position, media.length, image.description, image.kind)}
                    onFocus={() => setCurrent(image.id)}
                    onPointerDown={(event) => {
                      if (moves && event.button === 0 && event.pointerType !== 'touch') drag.press(image.id, event.clientX, event.clientY);
                    }}
                    onClick={() => {
                      if (drag.swallowClick()) return;
                      if (picked) return drop();
                      onOpen(image.id);
                    }}
                    onKeyDown={(event) => {
                      const back = event.key === 'ArrowLeft' || event.key === 'ArrowUp';
                      const on = event.key === 'ArrowRight' || event.key === 'ArrowDown';
                      if (back || on) {
                        event.preventDefault();
                        if (picked?.id === image.id) {
                          const to = index + (back ? -1 : 1);
                          if (to < 0 || to >= media.length) return;
                          keep.current = image.id;
                          onMove(image.id, to, true);
                        } else step(image.id, back ? -1 : 1);
                      } else if (event.key === ' ' && moves) {
                        event.preventDefault();
                        if (picked?.id === image.id) drop();
                        else {
                          setPicked({ id: image.id, from: index });
                          say(pickedUpSaid(position, image.kind));
                        }
                      } else if (event.key === 'Escape' && picked?.id === image.id) {
                        // Back where it was; the sheet or panel around the strip stays open.
                        event.preventDefault();
                        event.stopPropagation();
                        keep.current = image.id;
                        onMove(image.id, picked.from, true);
                        say(putBackSaid(picked.from + 1, image.kind));
                        setPicked(null);
                      } else if ((event.key === 'Delete' || event.key === 'Backspace') && editable) {
                        event.preventDefault();
                        const next = order[index + 1] ?? order[index - 1];
                        onRemove(image.id);
                        if (next) requestAnimationFrame(() => focusTile(next));
                      }
                    }}
                    onKeyUp={(event) => {
                      // Space is the pick-up, never a press that opens the image.
                      if (event.key === ' ' && moves) event.preventDefault();
                    }}
                    className={`absolute inset-0 overflow-hidden rounded-lg ${moves ? 'cursor-grab' : ''}`}
                  >
                    <Thumb media={image} />
                  </button>
                  {/* Its place, while it has the keyboard or is being moved. */}
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute top-1 left-1 h-5 min-w-5 items-center justify-center rounded-md bg-foreground px-1 text-xs font-semibold text-card tabular-nums ${lifted ? 'flex' : 'hidden group-focus-within/tile:flex'}`}
                  >
                    {position}
                  </span>
                  {/* The × keeps to its corner (44 px where the pointer is a finger, on a 96 px tile): a press on the tile's middle opens the image, never removes it. */}
                  {editable ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      aria-label={`Remove ${image.kind === 'video' ? 'video' : 'image'} ${position}`}
                      onClick={() => {
                        // The keyboard goes where Delete would send it, never to the page.
                        const next = order[index + 1] ?? order[index - 1] ?? 'add';
                        onRemove(image.id);
                        requestAnimationFrame(() => focusTile(next));
                      }}
                      className="group/x absolute top-0 right-0 flex size-8 items-start justify-end p-1 pointer-coarse:size-11"
                    >
                      <span className="flex size-5 items-center justify-center rounded-full bg-foreground/80 text-card group-hover/x:bg-foreground group-active/x:bg-foreground">
                        <X aria-hidden="true" className="size-3" />
                      </span>
                    </button>
                  ) : null}
                  {editable || described ? (
                    // Across the foot of the tile: said by the tile's own name to screen readers, a mark for the eyes. A
                    // press passes through to the tile under it, which opens the image (never a button hidden from screen readers).
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute inset-x-0 bottom-0 truncate rounded-b-lg px-1 text-center text-xs leading-5 pointer-coarse:leading-6 ${described ? 'bg-foreground/80 text-card' : 'border-t border-dashed border-input-edge bg-card/90 text-ink-secondary'}`}
                    >
                      {phone ? (described ? 'Described' : '+ Describe') : described ? 'Description' : '+ Description'}
                    </span>
                  ) : null}
                </>
              )}
            </div>
          );
        })}
        {shown.map((upload, at) => (
          // A group, not an image: a screen reader enters it and reaches Stop adding inside.
          <div key={upload.key} role="group" aria-label={tileSaid(upload)} className={`relative flex-none overflow-hidden rounded-lg bg-muted ring-1 ring-input-edge ${tile}`}>
            {upload.preview ? (
              upload.video ? (
                <video src={upload.preview} muted playsInline preload="metadata" aria-hidden="true" className="size-full object-contain opacity-40" />
              ) : (
                <img src={upload.preview} alt="" className="size-full object-contain opacity-40" />
              )
            ) : null}
            <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-1 text-center text-xs text-ink-secondary">
              {upload.state === 'checking' ? (
                // On a white strip, so the words read over any picture, a black one included.
                <span className="flex items-center gap-1 rounded-md bg-card/90 px-1 leading-5 text-foreground">
                  <span aria-hidden="true" className="size-2 flex-none rounded-full bg-foreground motion-safe:animate-pulse" />
                  <span>Getting it ready…</span>
                </span>
              ) : upload.state === 'waiting' ? (
                // Its turn has not come (three files are sent at a time), or the connection is gone.
                <span className="rounded-md bg-card/90 px-1 leading-5 text-foreground">Waiting…</span>
              ) : (
                <Ring part={upload.progress} />
              )}
            </span>
            {/* In the Tab order after the images, so a keyboard can stop an upload too. */}
            <button
              type="button"
              data-stop={upload.key}
              aria-label={`Stop adding ${upload.name}`}
              onClick={() => {
                // The keyboard goes to the next upload's Stop adding, else Add image (the last image when the post is full), never to the page.
                const after = shown[at + 1] ?? shown[at - 1];
                const fallback = order[order.length - 1] ?? 'add';
                onDismiss(upload.key);
                requestAnimationFrame(() => {
                  const stop = after ? group.current?.querySelector<HTMLElement>(`[data-stop="${after.key}"]`) : null;
                  if (stop) stop.focus();
                  else focusTile(fallback);
                });
              }}
              className="group/stop absolute top-0 right-0 flex size-8 items-start justify-end p-1 -outline-offset-2 pointer-coarse:size-11">
              <span className="flex size-5 items-center justify-center rounded-full bg-foreground/80 text-card group-hover/stop:bg-foreground group-active/stop:bg-foreground">
                <X aria-hidden="true" className="size-3" />
              </span>
            </button>
          </div>
        ))}
        {phone ? null : addTile}
      </div>
      {shown.some((upload) => upload.video && upload.state === 'checking') ? (
        // A video takes minutes to get ready. It joins the draft even after the composer closes, while the tab stays open.
        <p className="text-xs text-ink-secondary">Getting a video ready can take a few minutes. Keep this tab open.</p>
      ) : null}
      {full ? (
        <p id={fullId} className="text-xs text-ink-secondary">
          {full}
        </p>
      ) : null}
      {/* A file that was not added: the whole sentence, with what to do. The draft saves without it. */}
      {refused.map((upload) => (
        // Said when it was refused (the strip's status line), so it is not read out again here.
        <Notice
          key={upload.key}
          tone="not-posted"
          role={null}
          actions={
            <>
              {upload.canRetry ? (
                <Button variant="outline" size="sm" className="pointer-coarse:h-11" onClick={() => onRetry(upload.key)}>
                  Try again
                </Button>
              ) : null}
              <Button variant="outline" size="sm" className="pointer-coarse:h-11" aria-label={`Remove ${upload.name}`} onClick={() => onDismiss(upload.key)}>
                Remove
              </Button>
            </>
          }
        >
          <span className="[overflow-wrap:anywhere]">{upload.problem}</span>
        </Notice>
      ))}
    </div>
  );
}

/** How much of a file is sent: a ring that fills. Said in words at the start and the end, not at each percent. */
function Ring({ part }: { part: number }) {
  const around = 2 * Math.PI * 14;
  return (
    <svg aria-hidden="true" viewBox="0 0 36 36" className="size-9 -rotate-90">
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="3" className="stroke-input-edge" />
      <circle cx="18" cy="18" r="14" fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={around} strokeDashoffset={around * (1 - Math.min(1, Math.max(0, part)))} className="stroke-foreground transition-[stroke-dashoffset]" />
    </svg>
  );
}

/** A tile's picture: the image, or a video's first frame with its length in the corner. */
function Thumb({ media, className = '', lengthAt = 'left' }: { media: AttachedMedia; className?: string; lengthAt?: 'left' | 'right' }) {
  // The small copy (lib/draft-images.ts `smallPicture`): a tile never reads the stored file.
  const picture = smallPicture(media);
  if (media.kind !== 'video') return <img src={picture ?? media.url} alt="" decoding="async" draggable={false} className={`size-full object-contain ${className}`} />;
  return (
    <>
      {picture ? (
        <img src={picture} alt="" decoding="async" draggable={false} className={`pointer-events-none size-full object-contain ${className}`} />
      ) : (
        <video src={media.url} muted playsInline preload="metadata" aria-hidden="true" draggable={false} className={`pointer-events-none size-full object-contain ${className}`} />
      )}
      {typeof media.durationMs === 'number' ? (
        // A tick box holds the top left in a network's tab: the length moves to the top right there (no × in that tab).
        <span aria-hidden="true" className={`pointer-events-none absolute top-1 rounded-md bg-foreground/80 px-1 text-xs leading-5 text-card tabular-nums ${lengthAt === 'right' ? 'right-1' : 'left-1 group-focus-within/tile:hidden'}`}>
          {lengthOf(media.durationMs)}
        </span>
      ) : null}
    </>
  );
}

/** A video's length as a phone shows it: 0:07, 1:30, 10:00. */
export function lengthOf(durationMs: number): string {
  const seconds = Math.max(0, Math.round(durationMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
