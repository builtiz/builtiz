"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { DayPicker, getDefaultClassNames, type DayButton } from "react-day-picker"

import { Button, buttonVariants } from "@/components/ui/button"

/**
 * A month to pick one day in (react-day-picker, MIT), from shadcn's calendar, tuned to the app's tokens. The arrow
 * keys move between days, Page Up and Page Down between months, Home and End to the week's ends; Enter picks.
 * Days given as `modifiers.marked` carry a small lilac dot (the Scheduled colour): a post already waits that day.
 * Today is bold and blue inside a thin blue ring, so it is found without its colour.
 */
function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  components,
  ...props
}: React.ComponentProps<typeof DayPicker>) {
  const defaults = getDefaultClassNames()

  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn(
        "group/calendar p-1 [--cell-radius:var(--radius-md)] [--cell-size:--spacing(9)] pointer-coarse:[--cell-size:--spacing(11)]",
        className
      )}
      classNames={{
        root: cn("w-fit", defaults.root),
        months: cn("relative flex flex-col gap-4", defaults.months),
        month: cn("flex w-full flex-col gap-3", defaults.month),
        nav: cn("absolute inset-x-0 top-0 flex w-full items-center justify-between gap-1", defaults.nav),
        button_previous: cn(buttonVariants({ variant: "ghost" }), "size-(--cell-size) p-0 select-none aria-disabled:opacity-50", defaults.button_previous),
        button_next: cn(buttonVariants({ variant: "ghost" }), "size-(--cell-size) p-0 select-none aria-disabled:opacity-50", defaults.button_next),
        month_caption: cn("flex h-(--cell-size) w-full items-center justify-center px-(--cell-size)", defaults.month_caption),
        caption_label: cn("text-body font-semibold select-none", defaults.caption_label),
        month_grid: cn("w-full border-collapse", defaults.month_grid),
        weekdays: cn("flex", defaults.weekdays),
        weekday: cn("w-(--cell-size) text-xs font-normal text-muted-foreground select-none", defaults.weekday),
        week: cn("mt-1 flex w-full", defaults.week),
        day: cn("group/day relative size-(--cell-size) p-0 text-center select-none", defaults.day),
        today: cn("text-primary", defaults.today),
        outside: cn("text-muted-foreground", defaults.outside),
        // Dimmed once, by the day button's own disabled:opacity-50.
        disabled: cn("text-muted-foreground", defaults.disabled),
        hidden: cn("invisible", defaults.hidden),
        ...classNames,
      }}
      components={{
        Root: ({ className, rootRef, ...rest }) => <div data-slot="calendar" ref={rootRef} className={cn(className)} {...rest} />,
        Chevron: ({ className, orientation, ...rest }) =>
          orientation === "left" ? <ChevronLeftIcon className={cn("size-4", className)} {...rest} /> : <ChevronRightIcon className={cn("size-4", className)} {...rest} />,
        DayButton: CalendarDayButton,
        ...components,
      }}
      {...props}
    />
  )
}

function CalendarDayButton({ className, day, modifiers, ...props }: React.ComponentProps<typeof DayButton>) {
  const ref = React.useRef<HTMLButtonElement>(null)
  React.useEffect(() => {
    if (modifiers.focused) ref.current?.focus()
  }, [modifiers.focused])

  return (
    <Button
      ref={ref}
      variant="ghost"
      size="icon"
      data-day={day.isoDate}
      data-selected-single={modifiers.selected || undefined}
      className={cn(
        "relative size-(--cell-size) rounded-(--cell-radius) text-body font-[inherit] tabular-nums text-inherit data-[selected-single=true]:bg-primary data-[selected-single=true]:text-primary-foreground data-[selected-single=true]:hover:bg-primary",
        modifiers.today && "font-bold ring-1 ring-primary ring-inset",
        className
      )}
      {...props}
    >
      {props.children}
      {modifiers.marked ? (
        <span aria-hidden="true" className="absolute bottom-1 left-1/2 size-1 -translate-x-1/2 rounded-full bg-scheduled-foreground group-data-[selected-single=true]/button:bg-primary-foreground" />
      ) : null}
    </Button>
  )
}

export { Calendar, CalendarDayButton }
