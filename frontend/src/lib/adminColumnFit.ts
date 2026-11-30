/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Column sizing for the admin list grids (#1027). Pure functions only — the DOM
// side (measuring, writing widths, observers) lives in adminTableLayout.ts, so
// the distribution rules can be unit-tested without a layout engine.
//
// Every column has a MINIMUM (its truncation width, by size class, never above
// its maximum) and a MAXIMUM (its real content width on the current page: the
// widest cell or the header's longest word, whichever is wider). The container
// width is handed out minima first; spare space then fills the columns towards
// their maxima, smallest headroom first, so as many columns as possible show
// their full value; a second pass lets headers go back to one line; whatever is
// left goes to the flexible (name) column. Truncation therefore only appears
// when the sum of the maxima does not fit.

import type { ColumnDef, ColumnSize } from '../admin/types'

/** Minimum (truncation) width per size class, in rem. Approved by the owner. */
export const MIN_REM: Readonly<Record<ColumnSize, number>> = {
  flag: 4.25,
  num: 5,
  date: 6.5,
  code: 8,
  list: 8,
  enum: 8.25,
  user: 9,
  rel: 10,
  'rel-wide': 11,
  text: 15,
}

/** A column's size class: declared, else derived from how it renders. */
export function columnSize(col: Pick<ColumnDef, 'size' | 'boolean' | 'align'>): ColumnSize {
  if (col.size !== undefined) {
    return col.size
  }
  if (col.boolean === true) {
    return 'flag'
  }

  return col.align === 'right' ? 'num' : 'text'
}

/** Hiding priority: 1 is never hidden, higher numbers are hidden first. */
export function columnPriority(col: Pick<ColumnDef, 'priority'>): number {
  return col.priority ?? 1
}

/** One column as the planner sees it, in visual order. */
export interface PlanColumn {
  key: string
  /** Truncation width in px (already capped at `max`). */
  min: number
  /** Width this column claims when deciding what to hide: its size-class
   *  minimum NOT capped at the page's content, so the hidden set depends on
   *  the window and the columns only — paging, filtering or saving a row
   *  never shows or hides a column. Defaults to `min`. */
  hideMin?: number
  /** Content width in px with the header wrapped at its longest word. */
  max: number
  /** Content width in px with the header on one line (≥ max). */
  full: number
  priority: number
  /** May take whatever is left once every other column is at `full`; the
   *  first VISIBLE flex column does. */
  flex: boolean
}

export interface ColumnPlan {
  /** Keys hidden by "fit columns to width", in visual order. */
  hidden: string[]
  /** Width in px per visible column key. */
  widths: Record<string, number>
  /** Sum of the visible widths: the table width to set. */
  tableWidth: number
}

/** Minimum width in px for a size class, never above the measured maximum. */
export function minWidthPx(size: ColumnSize | null, max: number, remPx: number): number {
  if (size === null) {
    return max // selection + actions columns: exactly their content
  }

  return Math.min(max, Math.round(MIN_REM[size] * remPx))
}

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

// Water-filling towards `maxs`: equal shares of `free`, the column with the least
// headroom satisfied first, so the space reaches as many columns as possible.
function fill(widths: number[], maxs: readonly number[], free: number): number[] {
  if (free <= 0) {
    return widths
  }
  let remaining = free
  let open = widths.map((_, index) => index).filter((index) => (maxs[index] ?? 0) > (widths[index] ?? 0))
  while (remaining > 0.5 && open.length > 0) {
    open.sort((a, b) => ((maxs[a] ?? 0) - (widths[a] ?? 0)) - ((maxs[b] ?? 0) - (widths[b] ?? 0)))
    const share = remaining / open.length
    const first = open[0] ?? 0
    const need = (maxs[first] ?? 0) - (widths[first] ?? 0)
    const step = Math.min(need, share)
    for (const index of open) {
      widths[index] = (widths[index] ?? 0) + step
    }
    remaining -= step * open.length
    open = open.filter((index) => (maxs[index] ?? 0) - (widths[index] ?? 0) > 0.5)
  }

  return widths
}

/**
 * Distribute `avail` px over columns with the given minima and maxima.
 *
 * Stage 1 gives every column its minimum, stage 2 fills towards `maxs` (content
 * with the header wrapped at word boundaries), stage 3 towards `fulls` (header on
 * one line); the rest goes to `flexIndex`. Widths are whole px; the rounding
 * remainder also goes to the flex column, so a table that had room fills its
 * container exactly. When the minima do not fit, every column stays at its
 * minimum and the table is wider than `avail` (the grid then scrolls sideways).
 */
export function distributeWidths(
  mins: readonly number[],
  maxs: readonly number[],
  avail: number,
  flexIndex: number,
  fulls: readonly number[] = maxs,
): number[] {
  let widths = fill([...mins], maxs, avail - sum(mins))
  widths = fill(widths, fulls, avail - sum(widths))
  const rest = avail - sum(widths)
  if (rest > 0.5 && flexIndex >= 0) {
    widths[flexIndex] = (widths[flexIndex] ?? 0) + rest
  }
  const out = widths.map((width) => Math.floor(width))
  const gap = Math.floor(avail - sum(out))
  if (gap > 0 && gap < out.length && flexIndex >= 0 && sum(widths) >= avail - 0.5) {
    out[flexIndex] = (out[flexIndex] ?? 0) + gap
  }

  return out
}

/**
 * Decide which columns to hide and how wide the rest are.
 *
 * With `fit` on, whole priority levels are hidden, highest number first, while
 * the minima of the visible columns do not fit into `avail`. Priority 1 is never
 * hidden. With `fit` off nothing is hidden and the grid scrolls sideways when it
 * has to.
 */
export function planColumns(columns: readonly PlanColumn[], avail: number, fit: boolean): ColumnPlan {
  const hiddenSet = new Set<string>()
  if (fit) {
    const levels = [...new Set(columns.map((col) => col.priority).filter((priority) => priority > 1))].sort((a, b) => b - a)
    for (const level of levels) {
      const visibleMins = columns.filter((col) => !hiddenSet.has(col.key)).map((col) => col.hideMin ?? col.min)
      if (sum(visibleMins) <= avail) {
        break
      }
      for (const col of columns) {
        if (col.priority === level) {
          hiddenSet.add(col.key)
        }
      }
    }
  }
  const visible = columns.filter((col) => !hiddenSet.has(col.key))
  const out = distributeWidths(
    visible.map((col) => col.min),
    visible.map((col) => col.max),
    avail,
    visible.findIndex((col) => col.flex),
    visible.map((col) => Math.max(col.full, col.max)),
  )
  const widths: Record<string, number> = {}
  visible.forEach((col, index) => {
    widths[col.key] = out[index] ?? col.min
  })

  return {
    hidden: columns.filter((col) => hiddenSet.has(col.key)).map((col) => col.key),
    widths,
    tableWidth: sum(out),
  }
}

/** Why a layout ran: only a toggle or a resize may announce a changed set. */
export type LayoutCause = 'toggle' | 'resize' | 'data'

/**
 * Whether a newly computed hidden set must be announced: only when it differs
 * from the previous one, never on the first layout, and never when the change
 * came from data (load, page, filter) rather than from the user's toggle or a
 * resize.
 */
export function shouldAnnounce(previous: readonly string[] | null, next: readonly string[], cause: LayoutCause): boolean {
  if (previous === null || cause === 'data') {
    return false
  }

  return previous.join('\u0000') !== next.join('\u0000')
}

// ---- "Fit columns to width" preference -------------------------------------
// Per browser, shared by all admin entities, same pattern as the density
// setting: the default (on) is not stored, only "off" is written.

export const FIT_COLUMNS_KEY = 'timetracker-admin-fit-columns'

// Session-only override, set when the preference could not be stored (private
// mode, full storage): reads then return it instead of the stale stored value.
let fitOverride: boolean | null = null

export function getFitColumns(): boolean {
  if (fitOverride !== null) {
    return fitOverride
  }
  try {
    return window.localStorage.getItem(FIT_COLUMNS_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setFitColumns(on: boolean): void {
  try {
    if (on) {
      window.localStorage.removeItem(FIT_COLUMNS_KEY)
    } else {
      window.localStorage.setItem(FIT_COLUMNS_KEY, 'off')
    }
    fitOverride = null
  } catch {
    // Not stored — the preference lasts for this session only.
    fitOverride = on
  }
}
