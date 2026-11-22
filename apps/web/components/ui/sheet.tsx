"use client"

import * as React from "react"
import { Dialog as SheetPrimitive } from "radix-ui"
import { XIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"

/**
 * A panel from the right edge, over the screen it belongs to, which stays behind it as it was: for opening one item
 * of a place without leaving the place. Full width on a phone. Radix handles focus, Escape and the way back for
 * the keyboard. It fades only, 150 ms, like `Dialog`.
 */
function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />
}

/** A press on a message (a toast with Undo) is not a press outside the panel: the panel stays. */
function keepForMessages(event: { target: EventTarget | null; preventDefault(): void }) {
  if ((event.target as HTMLElement | null)?.closest?.("[data-sonner-toaster]")) event.preventDefault()
}

function SheetContent({
  className,
  children,
  title,
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  /** The panel's name, at its top beside the close button. */
  title: string
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 isolate z-50 bg-foreground/25 duration-150 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
      />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        aria-describedby={undefined}
        onPointerDownOutside={keepForMessages}
        onInteractOutside={keepForMessages}
        className={cn(
          "fixed inset-y-0 right-0 z-50 flex w-full flex-col gap-1.5 overflow-y-auto bg-background px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-body shadow-card ring-1 ring-foreground/10 duration-150 outline-none sm:max-w-sheet data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
          className
        )}
        {...props}
      >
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
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  )
}

export { Sheet, SheetContent }
