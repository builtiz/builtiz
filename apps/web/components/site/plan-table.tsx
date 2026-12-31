'use client';

import type { ReactNode } from 'react';
import type { PlanColumn, PlanRow } from '@/lib/site-pricing';
import { Either } from './choice-of-two';
import { usePricingChoice } from './pricing-choice';
import { cn } from '@/lib/utils';

const RULE = 'border-input-edge/30';

/**
 * The plans side by side (docs/design-system.md, "Public pages"): one white panel, a column per plan, a row for each
 * thing that differs. Every cell says under its figure what the figure counts, so a cell reads without its row's name.
 *
 * From 768 px it is drawn as a table. Narrower, the three plans stay side by side: each row's name becomes a grey
 * band across the panel with its three cells under it, and the plan names and prices stay under the site's bar while
 * the table scrolls (not on a screen under 480 px tall, where they would cover half of it). Rows drawn as grids can
 * lose a table's meaning in some browsers, so every part also names its role.
 *
 * The prices depend on a `ChoiceOfTwo` in the same `group/choice` (`Either`): both periods are in the HTML.
 * `actions` aligns each link with its plan and stays below the features, outside the sticky header.
 */
export function PlanTable({ caption, columns, rows, actions, networkMarks }: {
  caption: string;
  columns: PlanColumn[];
  rows: PlanRow[];
  actions: ReactNode[];
  networkMarks: ReactNode;
}) {
  const recommended = usePricingChoice()?.recommended;
  return (
    <div className="rounded-3xl border border-input-edge/30 bg-card shadow-card">
      <table role="table" className="block w-full border-separate border-spacing-0 text-left md:table md:table-fixed">
        <caption className="sr-only">{caption}</caption>
        <thead
          role="rowgroup"
          className="sticky top-16 z-10 block rounded-t-3xl bg-card text-foreground shadow-[0_1px_0_rgb(139_144_160/0.6),0_8px_12px_-10px_rgb(27_29_34/0.25)] sm:top-[4.5rem] md:table-header-group md:bg-transparent md:shadow-none [@media(max-height:480px)]:static"
        >
          <tr role="row" className="grid grid-cols-3 md:table-row">
            {/* Narrower than 768 px it stays in the row for a screen reader, empty, so each plan's name still heads its own column. */}
            <td role="cell" className="align-middle text-lead text-foreground max-md:sr-only md:table-cell md:w-[32%] md:rounded-tl-3xl md:bg-[#f0f2f9] md:px-6 md:py-5 lg:px-8">
              <span className="max-md:hidden font-semibold">What’s included</span>
            </td>
            {columns.map((column) => (
              <th
                key={column.name}
                role="columnheader"
                scope="col"
                abbr={column.label}
                className={cn(
                  'px-3.5 py-3.5 align-top font-normal not-first-of-type:border-l border-card first-of-type:max-md:rounded-tl-3xl last:rounded-tr-3xl max-[22.5rem]:px-2.5 md:border-l md:px-5 md:py-5 md:last:rounded-tr-3xl lg:px-7',
                  column.name === recommended ? 'bg-scheduled ring-2 ring-inset ring-scheduled-foreground' : ({ free: 'bg-[#dff3ff]', builder: 'bg-[#dfe4ff]', pro: 'bg-[#ffe5d4]' })[column.name],
                )}
              >
                <span className="block text-lead font-semibold md:text-title">{column.label}</span>
                {column.name === recommended ? (
                  <span className="mt-0.5 block text-body font-semibold text-scheduled-foreground">Your estimate</span>
                ) : null}
                <span className="mt-0.5 block text-heading font-bold tracking-[-0.03em] tabular-nums lining-nums min-[23.4375rem]:text-hero-phone md:text-statement lg:text-hero">
                  <Either first={column.month.price} second={column.year.price} />
                </span>
                <span className="block text-body text-ink-secondary md:text-lead">
                  <Either first={column.month.per} second={column.year.per} />
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block md:table-row-group">
          <tr role="row" className="grid grid-cols-3 md:table-row">
            <th role="rowheader" scope="row" className="col-span-3 bg-accent px-3.5 py-2.5 text-lead font-semibold max-[22.5rem]:px-2.5 md:bg-transparent md:px-6 md:py-4 md:text-title lg:px-8">
              Good for
            </th>
            {columns.map(({ name, fit }) => (
              <td key={name} role="cell" className={cn(`px-3.5 py-3 text-body leading-5 text-ink-secondary not-first-of-type:border-l max-[22.5rem]:px-2.5 md:px-5 md:py-4 md:text-lead lg:px-7 ${RULE}`, name === recommended && 'bg-scheduled/50')}>
                {fit}
              </td>
            ))}
          </tr>
          {rows.map((row) => (
            <tr key={row.id} role="row" className="grid grid-cols-3 md:table-row">
              <th
                role="rowheader"
                scope="row"
                className={`col-span-3 bg-accent px-3.5 py-2.5 align-top text-lead font-semibold text-balance max-[22.5rem]:px-2.5 md:border-t md:bg-transparent md:px-6 md:py-4 md:text-title lg:px-8 ${RULE}`}
              >
                {row.name}
                {row.id === 'other' ? networkMarks : null}
                {row.note ? <span className="mt-0.5 block text-body font-normal text-ink-secondary">{row.note}</span> : null}
              </th>
              {row.cells.map((cell, index) => (
                <td
                  key={columns[index]?.name ?? index}
                  role="cell"
                  className={cn(`px-3.5 py-3.5 align-top not-first-of-type:border-l max-[22.5rem]:px-2.5 md:border-t md:border-l md:px-5 md:py-4 lg:px-7 ${RULE}`, columns[index]?.name === recommended && 'bg-scheduled/50')}
                >
                  <span className={`block text-title tabular-nums lining-nums min-[23.4375rem]:text-step md:text-display ${cell.none ? 'text-muted-foreground' : 'font-semibold'}`}>{cell.value}</span>
                  <span className={`mt-0.5 block text-body text-balance ${cell.none ? 'text-muted-foreground' : 'text-ink-secondary'}`}>{cell.unit}</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {actions.some(Boolean) ? (
          <tfoot role="rowgroup" className="block md:table-footer-group">
            <tr role="row" className="grid grid-cols-3 md:table-row">
              <td role="cell" className={`max-md:sr-only md:border-t ${RULE}`}>
                <span className="sr-only">Choose a plan</span>
              </td>
              {columns.map(({ name }, index) => (
                <td key={name} role="cell" className={cn(`min-w-0 border-t p-2.5 md:border-l md:px-5 md:py-4 lg:px-7 ${RULE}`, name === recommended && 'bg-scheduled/50')}>
                  {actions[index]}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
