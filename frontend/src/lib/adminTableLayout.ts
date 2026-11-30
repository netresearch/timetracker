/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// DOM side of the admin grid column sizing (#1027): measure every column's
// content width once, plan widths and hidden columns with the pure rules in
// adminColumnFit.ts, and write the result to the header cells of the
// `table-layout: fixed` table. Re-runs when the scroller's width changes, when
// the rendered rows change (data, page, filter, option labels arriving), when
// density or text size change, and when the web fonts have loaded.

import { createSignal, onCleanup, type Accessor } from 'solid-js'

import type { ColumnDef } from '../admin/types'
import { columnPriority, columnSize, MIN_REM, minWidthPx, planColumns, shouldAnnounce, type LayoutCause, type PlanColumn } from './adminColumnFit'

/** Key of the leading selection column and the trailing actions column. */
export const SELECT_COL = '__select'
export const ACTIONS_COL = '__actions'

export interface AdminTableLayoutOptions {
  columns: Accessor<readonly ColumnDef[]>
  /** "Fit columns to width": hide low-priority columns while they do not fit. */
  fit: Accessor<boolean>
  /** Called when the hidden set changed because of a toggle or a resize. */
  onAnnounce: (hiddenKeys: readonly string[]) => void
}

export interface AdminTableLayout {
  /** Keys of the hidden columns, in visual order. */
  hidden: Accessor<readonly string[]>
  /** Whether content lies under the sticky actions column (shadow on). */
  overflowEnd: Accessor<boolean>
  setScroller: (el: HTMLElement) => void
  setTable: (el: HTMLTableElement) => void
  /** Re-plan now; `cause` decides whether a changed hidden set is announced. */
  relayout: (cause: LayoutCause) => void
  /** Update the actions-column shadow after a scroll. */
  onScroll: () => void
}

function remPx(): number {
  const root = getComputedStyle(document.documentElement)
  const size = Number.parseFloat(root.fontSize)
  const scale = Number.parseFloat(root.getPropertyValue('--font-scale'))

  return (Number.isFinite(size) && size > 0 ? size : 16) * (Number.isFinite(scale) && scale > 0 ? scale : 1)
}

export function createAdminTableLayout(options: AdminTableLayoutOptions): AdminTableLayout {
  let scroller: HTMLElement | undefined
  let table: HTMLTableElement | undefined
  // Compared by content: a relayout that hides the same columns must not
  // re-sync the grid or re-render every cell.
  const [hidden, setHidden] = createSignal<readonly string[]>([], {
    equals: (a, b) => a.length === b.length && a.every((key, index) => key === b[index]),
  })
  const [overflowEnd, setOverflowEnd] = createSignal(false)
  let previous: readonly string[] | null = null
  let lastWidth = -1
  let running = false
  // A toggle or resize that arrived while an editor was open: the run after the
  // edit must still be allowed to announce what it changed.
  let deferredCause: LayoutCause | null = null

  function headerCells(): { key: string; th: HTMLTableCellElement }[] {
    const row = table?.tHead?.rows[0]
    if (!row) {
      return []
    }
    const cells = Array.from(row.cells)

    return cells.map((th, index) => ({
      key: th.dataset.colKey ?? (index === 0 ? SELECT_COL : ACTIONS_COL),
      th,
    }))
  }

  // Content widths with auto layout and truncation off: once with the header
  // wrapped at its longest word, once with the header on one line. Hidden
  // columns are shown for the measurement (CSS: .is-measuring).
  function measure(): Map<string, { max: number; full: number }> | null {
    if (!table) {
      return null
    }
    const cells = headerCells()
    for (const { th } of cells) {
      th.style.inlineSize = ''
    }
    table.style.inlineSize = ''
    const read = (mode: string): number[] => {
      table!.classList.add('is-measuring', mode)
      const widths = cells.map(({ th }) => Math.ceil(th.getBoundingClientRect().width))
      table!.classList.remove('is-measuring', mode)

      return widths
    }
    const word = read('is-measuring-word')
    const full = read('is-measuring-full')
    const result = new Map<string, { max: number; full: number }>()
    cells.forEach(({ key }, index) => {
      const max = word[index] ?? 0
      result.set(key, { max, full: Math.max(max, full[index] ?? 0) })
    })

    return result
  }

  function updateOverflowEnd(): void {
    if (scroller) {
      setOverflowEnd(scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 1)
    }
  }

  // One planner column per header cell, in visual order.
  function buildPlan(measured: Map<string, { max: number; full: number }>): PlanColumn[] {
    const rem = remPx()
    const byKey = new Map(options.columns().map((col) => [col.key, col]))
    const plan: PlanColumn[] = headerCells().map(({ key }) => {
      const size = measured.get(key) ?? { max: 0, full: 0 }
      const col = byKey.get(key)
      const sizeClass = col ? columnSize(col) : null

      return {
        key,
        min: minWidthPx(sizeClass, size.max, rem),
        hideMin: sizeClass === null ? size.max : Math.round(MIN_REM[sizeClass] * rem),
        max: size.max,
        full: size.full,
        priority: col ? columnPriority(col) : 1,
        // Every free-text column may take the rest; the first visible one does.
        flex: sizeClass === 'text',
      }
    })
    // No free-text column (e.g. contracts): the first data column takes the rest.
    if (!plan.some((col) => col.flex)) {
      const first = plan.find((col) => col.key !== SELECT_COL && col.key !== ACTIONS_COL)
      if (first) {
        first.flex = true
      }
    }

    return plan
  }

  // Measured offsets for the bounded height and the sticky scroll padding.
  function writeOffsets(sc: HTMLElement, tbl: HTMLTableElement): void {
    if (tbl.tHead) {
      sc.style.setProperty('--admin-thead-h', `${Math.ceil(tbl.tHead.getBoundingClientRect().height + 4)}px`)
    }
    const actions = headerCells().at(-1)?.th
    if (actions) {
      sc.style.setProperty('--admin-actions-w', `${Math.ceil(actions.getBoundingClientRect().width + 8)}px`)
    }
    updateTop()
    updateOverflowEnd()
  }

  function relayout(cause: LayoutCause): void {
    // jsdom (no layout) and a hidden scroller report 0: nothing to size.
    if (running || !scroller || !table || scroller.clientWidth === 0) {
      return
    }
    // An open inline editor sizes its own cell; re-measuring would read the
    // editor instead of the value. The row's re-render after the edit re-runs this.
    if (table.querySelector('[data-inline-editing]') !== null) {
      if (cause !== 'data') {
        deferredCause = cause
      }

      return
    }
    // A different width than the last plan IS a resize, whichever observer got
    // here first (a row change can run before the ResizeObserver callback).
    const widthChanged = lastWidth !== -1 && scroller.clientWidth !== lastWidth
    const effectiveCause: LayoutCause = deferredCause ?? (cause === 'data' && widthChanged ? 'resize' : cause)
    deferredCause = null
    running = true
    try {
      const measured = measure()
      if (measured === null) {
        return
      }
      const result = planColumns(buildPlan(measured), scroller.clientWidth, options.fit())
      for (const { key, th } of headerCells()) {
        const width = result.widths[key]
        th.style.inlineSize = width === undefined ? '' : `${width}px`
      }
      table.style.inlineSize = `${result.tableWidth}px`
      setHidden(result.hidden)
      if (shouldAnnounce(previous, result.hidden, effectiveCause)) {
        options.onAnnounce(result.hidden)
      }
      previous = result.hidden
      lastWidth = scroller.clientWidth
      writeOffsets(scroller, table)
    } finally {
      running = false
    }
  }

  function updateTop(): void {
    if (scroller) {
      scroller.style.setProperty('--admin-grid-top', `${Math.max(0, Math.round(scroller.getBoundingClientRect().top + window.scrollY))}px`)
    }
  }

  // Coalesce bursts (a Solid re-render touches many nodes) into one layout per
  // frame. The frame callback runs before that frame's paint.
  let frame = 0
  let pendingCause: LayoutCause | null = null
  function schedule(cause: LayoutCause): void {
    // A resize outranks a data change for the announcement decision.
    pendingCause = pendingCause === 'resize' || cause === 'resize' ? 'resize' : cause
    if (frame !== 0) {
      return
    }
    frame = requestAnimationFrame(() => {
      frame = 0
      const next = pendingCause ?? 'data'
      pendingCause = null
      relayout(next)
    })
  }

  const resizeObserver = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => {
        if (scroller && scroller.clientWidth !== lastWidth) {
          schedule('resize')
        } else {
          updateTop()
        }
      })
    : null
  const rowObserver = typeof MutationObserver === 'function' ? new MutationObserver(() => schedule('data')) : null
  // Density (data-density) and text size (--font-scale on the root's style)
  // change content widths without necessarily resizing the scroller.
  const rootObserver = typeof MutationObserver === 'function' ? new MutationObserver(() => schedule('data')) : null
  rootObserver?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-density', 'style', 'class'] })
  // A first measure before the web fonts arrive would size for the fallback font.
  void document.fonts?.ready.then(() => schedule('data'))

  onCleanup(() => {
    resizeObserver?.disconnect()
    rowObserver?.disconnect()
    rootObserver?.disconnect()
    if (frame !== 0) {
      cancelAnimationFrame(frame)
    }
  })

  return {
    hidden,
    overflowEnd,
    setScroller: (el) => {
      // A remounted grid (after a load error) hands in a new element: let go
      // of the old one.
      if (scroller !== undefined && scroller !== el) {
        resizeObserver?.unobserve(scroller)
        if (scroller.parentElement) {
          resizeObserver?.unobserve(scroller.parentElement)
        }
      }
      scroller = el
      resizeObserver?.observe(el)
      // The shell around the grid grows when the toolbar wraps (bulk bar,
      // notices): the grid then moves down without resizing, and its height
      // budget (--admin-grid-top) must follow.
      if (el.parentElement) {
        resizeObserver?.observe(el.parentElement)
      }
      schedule('data')
    },
    setTable: (el) => {
      if (table !== undefined && table !== el) {
        rowObserver?.disconnect()
      }
      table = el
      // Rows (childList) and cell text (characterData) — attribute writes, which
      // this layout itself makes, are deliberately not observed.
      rowObserver?.observe(el, { childList: true, subtree: true, characterData: true })
      schedule('data')
    },
    relayout,
    onScroll: updateOverflowEnd,
  }
}
