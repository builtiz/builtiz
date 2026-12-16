"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "radix-ui"
import { XIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"

/**
 * A panel from the right edge, over the screen it belongs to, which stays behind it as it was: for opening one item
 * of a place without leaving the place. Full width on a phone. From the left: Write's folded list. From the foot:
 * the phone layout's sheets ("Where this post goes", "Preview"). Radix handles focus, Escape and the way back for
 * the keyboard. It fades only, 150 ms, like `Dialog`.
 */
function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

/** A press on a message (a toast with Undo) is not a press outside the panel: the panel stays. */
function keepForMessages(event: { target: EventTarget | null; preventDefault(): void }) {
  if ((event.target as HTMLElement | null)?.closest?.("[data-sonner-toaster]")) event.preventDefault()
}

const SIDES = {
  right:
    "inset-y-0 right-0 w-full gap-1.5 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:max-w-sheet",
  left:
    "inset-y-0 left-0 w-full gap-1.5 overflow-y-auto px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:w-[calc(var(--spacing-list)+1.5rem)]",
  // From the foot, over the piece it belongs to (its place is given by `style`, else the whole width): the
  // phone's sheets. It rises 180 ms; the page behind is inert, as under every panel.
  bottom:
    "inset-x-0 bottom-0 max-h-[calc(100dvh-2.75rem)] overflow-hidden rounded-t-[20px] bg-rail duration-[180ms] data-open:slide-in-from-bottom-8",
} as const

function SheetContent({
  className,
  children,
  title,
  side = "right",
  titleHidden = false,
  footer,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  /** The panel's name, at its top beside the close button. */
  title: string
  side?: keyof typeof SIDES
  /** The name is read, not shown: the content names itself (a sheet from the foot only). */
  titleHidden?: boolean
  /** Pinned at the foot of a sheet from the foot: its one button ("Done"). */
  footer?: React.ReactNode
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 isolate z-50 bg-foreground/25 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
      />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        data-side={side}
        aria-describedby={undefined}
        onPointerDownOutside={keepForMessages}
        onInteractOutside={keepForMessages}
        className={cn(
          "fixed z-50 flex flex-col bg-background text-body shadow-card ring-1 ring-foreground/10 duration-150 focus:outline-hidden data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
          SIDES[side],
          className
        )}
        {...props}
      >
        {side === "bottom" ? (
          <>
            <SheetPrimitive.Title className={titleHidden ? "sr-only" : "flex-none px-4 pt-4 pb-1 text-lead font-semibold tracking-[-0.01em]"}>{title}</SheetPrimitive.Title>
            <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
            {footer ? <div className="flex-none border-t bg-card px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">{footer}</div> : null}
          </>
        ) : (
          <>
            {/* The name and the way out stay in view while the panel scrolls. */}
            <div className="sticky top-0 z-10 -mx-3 flex min-h-9 items-center justify-between gap-3 bg-background px-3 pt-3 pb-1.5 pl-4.5">
              <SheetPrimitive.Title className="text-title font-bold tracking-[-0.01em]">{title}</SheetPrimitive.Title>
              <SheetPrimitive.Close asChild>
                <Button variant="ghost" size="icon" className="hover:bg-accent pointer-coarse:size-11">
                  <XIcon />
                  <span className="sr-only">Close</span>
                </Button>
              </SheetPrimitive.Close>
            </div>
            {children}
          </>
        )}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  )
}

/** Closes the sheet it is in. */
const SheetClose = SheetPrimitive.Close

export { Sheet, SheetClose, SheetContent }
