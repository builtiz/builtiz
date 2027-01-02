"use client"

import { useEffect, useState, type CSSProperties } from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { ALERT_REGION, POLITE_REGION, undoShowing } from "../../lib/toasts"
import { coveredFor, openLayers, typingIn, undoKey } from "../../lib/schedule-bar"

/** Where a message sits: desktop, centred in the bar at the top of the open place; a phone, just over the bar at the foot. */
type Place = { position: "top-center" | "bottom-center"; offset: string | { top?: number; bottom?: number }; left?: number }

const NARROW = "(max-width: 639px)"

function placeNow(): Place {
  const visible = (el: Element) => {
    const box = el.getBoundingClientRect()
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight
  }
  if (window.matchMedia(NARROW).matches) {
    // Over the composer's bar at the foot when there is one, so it never covers its buttons; in a sheet or dialog,
    // over its last button ("Done"), so it covers neither that nor the page behind.
    const dialog = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].filter(visible).at(-1)
    // A centered dialog ends with an absolutely positioned close icon at its top.
    // Use the space below the dialog instead of anchoring a message to that icon.
    if (dialog?.matches('[data-slot="dialog-content"]')) return { position: "bottom-center", offset: { bottom: 12 } }
    const bar = dialog
      ? [...dialog.querySelectorAll("button")].filter(visible).at(-1)
      : [...document.querySelectorAll("[data-compose-bar]")].filter(visible).at(-1)
    const over = bar ? Math.max(16, window.innerHeight - bar.getBoundingClientRect().top + 9) : 16
    return { position: "bottom-center", offset: { bottom: over } }
  }
  // The open draft's header, else the place's top bar: the last one drawn is the one in front (a panel over the Calendar).
  const anchors = [...document.querySelectorAll("[data-message-anchor], main header")].filter(visible)
  const anchor = anchors.at(-1)
  if (!anchor) return { position: "top-center", offset: { top: 16 } }
  const box = anchor.getBoundingClientRect()
  return { position: "top-center", offset: { top: Math.max(4, box.top + (box.height - 44) / 2) }, left: box.left + box.width / 2 }
}

const Toaster = (props: ToasterProps) => {
  const [place, setPlaceState] = useState<Place>({ position: "top-center", offset: { top: 16 } })
  // A new place only when it moved, so a measure that finds the same place draws nothing again.
  const setPlace = (next: Place) => setPlaceState((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next))

  useEffect(() => {
    // Measured when said and again once the press has been drawn (a sheet may grow or a bar move with it).
    const again = () => {
      setPlace(placeNow())
      requestAnimationFrame(() => requestAnimationFrame(() => setPlace(placeNow())))
    }
    again()
    window.addEventListener("builtiz:message", again)
    window.addEventListener("resize", again)
    // A sheet or dialog that opens or closes while a message shows moves it too (on a phone, the check before
    // Schedule opened under a "connected" message and was covered by it). Dialogs are drawn at the page's end.
    // Measured on the next frame and again once a sheet has slid in (180 ms); only while a message shows.
    let waiting = 0
    let settled: ReturnType<typeof setTimeout> | undefined
    const layers = new MutationObserver(() => {
      if (waiting || !document.querySelector("[data-sonner-toast]")) return
      waiting = requestAnimationFrame(() => {
        waiting = 0
        setPlace(placeNow())
      })
      clearTimeout(settled)
      settled = setTimeout(() => setPlace(placeNow()), 220)
    })
    layers.observe(document.body, { childList: true })
    return () => {
      window.removeEventListener("builtiz:message", again)
      window.removeEventListener("resize", again)
      layers.disconnect()
      cancelAnimationFrame(waiting)
      clearTimeout(settled)
    }
  }, [])

  useEffect(() => {
    // Messages are read through the two regions below, by tone (lib/toasts.ts), so sonner's own list stays quiet:
    // otherwise a refusal would be heard twice. React leaves the attribute alone, as its own value never changes.
    document.querySelector('section[aria-label^="Messages"]')?.setAttribute("aria-live", "off")
    // Command or Control with Z presses the message's Undo: never while typing in a field or the words, nor under a
    // menu or a dialog over the place the keys are in (lib/schedule-bar.ts coveredFor). Heard first, so the newest Undo wins over the settled bar's.
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || !undoKey(event)) return
      const undo = undoShowing()
      if (!undo) return
      if (typingIn(event.target as HTMLElement | null) || coveredFor(document.activeElement, openLayers())) return
      event.preventDefault()
      undo()
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [])

  return (
    <>
      <Sonner
        // Builtiz has one light look (docs/design-system.md), so messages never follow the system theme.
        theme="light"
        // Pressable also while a dialog or panel is open, which turns presses off for the rest of the page.
        className="toaster group pointer-events-auto"
        // One message at a time (lib/toasts.ts replaces the one before); the card is components/message-card.tsx.
        visibleToasts={1}
        position={place.position}
        offset={place.offset}
        mobileOffset={{ left: 12, right: 12, ...(typeof place.offset === "object" ? place.offset : {}) }}
        style={
          {
            "--width": "min(40rem, calc(100vw - 24px))",
            // The sidebar shifts the header’s center on tablets. Keep the whole card, including Close, in view.
            ...(place.left !== undefined ? {
              left: `clamp(calc(var(--width) / 2 + 12px), ${place.left}px, calc(100% - var(--width) / 2 - 12px))`,
            } : {}),
          } as CSSProperties
        }
        toastOptions={{ unstyled: true, className: "w-full" }}
        {...props}
      />
      {/* aria-live keeps them heard while a dialog is open: Radix hides the rest of the page from screen readers but spares live regions. */}
      <div id={POLITE_REGION} role="status" aria-live="polite" aria-atomic="true" className="sr-only" />
      <div id={ALERT_REGION} role="alert" aria-live="assertive" aria-atomic="true" className="sr-only" />
    </>
  )
}

export { Toaster }
