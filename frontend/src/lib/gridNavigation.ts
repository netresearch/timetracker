/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createEffect, onCleanup, type Accessor } from 'solid-js'

// Keyboard navigation for `.data-table` grids, following the WAI-ARIA APG
// "Grid" pattern. Used as a SolidJS directive (`use:gridNav`) so its listeners
// and state are tied to the table element's lifetime (correct disposal when a
// <Show>/<Suspense> swaps the table). The roving tabindex and current row are
// derived from a tracked active cell and re-applied reactively when the row
// data changes — so focus and the highlight survive filtering/sorting/refetch
// instead of being wiped by the <For> reconcile.
//
// The grid is a single Tab stop: Arrow keys move between cells, Home/End and
// Ctrl+Home/End jump within the row / whole grid, PageUp/Down move a viewport of
// rows, Enter/F2 moves focus into a cell's control and Tab/Shift+Tab move
// between several controls in a cell, Escape returns to the cell. ArrowUp off
// the header row calls onExit('up') so the page can hand focus elsewhere. Full
// grid semantics are exposed: role=grid (+ aria-readonly for read-only tables),
// aria-rowcount/colcount, aria-rowindex/colindex, aria-current on the focused row.

type Cell = HTMLTableCellElement

const INTERACTIVE = 'button, a[href], input, select, textarea'
const FALLBACK_PAGE_ROWS = 10

// Rows that carry no entry data and must be skipped by vertical nav and the
// page-edge landing (a save-error row beneath an entry, or a `.grid-divider`
// section band). They keep the grid roles the sync loop assigns, so they only
// need to be invisible to movement, not to the ARIA structure.
function isNonDataRow(row: HTMLTableRowElement | undefined): boolean {
  return row?.classList.contains('row-error') === true || row?.classList.contains('grid-divider') === true
}

// A cell of a column the owner has hidden (the admin grids' "fit columns to
// width", #1027): display:none, so it can neither take focus nor hold the tab
// stop. Movement steps over it in the direction of travel.
function isHiddenCell(cell: Element | undefined): boolean {
  return cell?.hasAttribute('data-col-hidden') === true
}

/** How a cell edit was triggered: Enter/F2 open an empty editor; 'type' opens
 *  one seeded with the printable character the user pressed. */
export type ActivateKey = 'Enter' | 'F2' | 'type'

/** The four directions the roving cursor can move. */
export type MoveDirection = 'up' | 'down' | 'left' | 'right'

/** Imperative roving handle the grid hands to an inline-edit owner so it can
 *  move the active cell through the SAME `setActive()` the arrow keys use —
 *  keeping the grid the single writer of the roving tabindex + aria-current. */
export interface GridMoveHandle {
  /** Move the active cell one step (clamped at the edges) and focus it. */
  move: (direction: MoveDirection) => void
  /** Re-focus the current active cell (e.g. after an editor is dismissed). */
  focusActive: () => void
  /** Make a specific cell (by data-row-id + data-col-key) the active one and focus
   *  it — for jumping straight to a target cell (e.g. the next required field). */
  focusCell: (rowId: number, colKey: string) => void
}

export interface GridNavOptions {
  /** Reactive row data. Reading it subscribes the grid to re-sync (roles,
   *  roving tabindex, focus restoration) whenever the rendered rows change. */
  items?: Accessor<readonly unknown[]>
  /** Read-only data table → role=grid with aria-readonly (no cell editing). */
  readonly?: boolean
  /** Called when navigating off an edge (currently 'up' off the header row). */
  onExit?: (direction: MoveDirection) => void
  /** Begin editing the focused cell. Called on Enter/F2 and on a printable key
   *  (key='type', `initial` = the character). Return true if an editor was
   *  opened so the grid suppresses its default "focus first control". */
  onActivate?: (cell: Cell, key: ActivateKey, initial?: string) => boolean
  /** Receives the roving handle on setup and `null` on disposal, so an
   *  inline-edit owner can move the active cell after committing an edit. */
  moveRef?: (handle: GridMoveHandle | null) => void
  /** Toggle the focused cell's row selection. Called on Space (from any cell);
   *  return true if it handled the key, so the grid skips its default Space
   *  behaviour (focus a control / seed an editor). Lets a selectable grid be
   *  ticked with a single keystroke from anywhere in the row. */
  onRowSelectToggle?: (cell: Cell) => boolean
  /** Page the data at a vertical edge: PageUp on the top data row asks for the
   *  'prev' page, PageDown on the bottom row for 'next'. Return true if the page
   *  changed (the grid then lands on the last/first row of the new page), so an
   *  adjacent page is one keystroke away without scrolling the cursor across the
   *  whole table. Return false (e.g. already at the first/last page) to fall
   *  back to the normal within-page PageUp/Down. */
  onPageEdge?: (direction: 'prev' | 'next') => boolean
  /** Reactive token for which columns are hidden (cells marked
   *  `data-col-hidden`). Reading it re-syncs the grid when it changes, so the
   *  roving tab stop never stays on a hidden cell. */
  hiddenColumns?: Accessor<unknown>
}

interface GridController {
  /** Re-apply ARIA + roving tabindex and restore the active cell/focus. */
  sync: () => void
  /** Remove listeners. */
  dispose: () => void
}

function setupGridNav(table: HTMLTableElement, options: GridNavOptions): GridController {
  let active: [number, number] = [0, 0]
  // The element we last focused, so a re-render that removes it is detectable.
  let activeCellEl: Cell | null = null
  // Its row/column identity, which survives a reorder that the coordinates do
  // not (#702). Null for cells that carry no data-row-id, e.g. header cells.
  let activeRowId: string | null = null
  let activeColKey: string | null = null

  const rows = (): HTMLTableRowElement[] => Array.from(table.rows)
  const cellsOf = (row: HTMLTableRowElement): Cell[] => Array.from(row.cells)

  // Height of the viewport the grid actually scrolls within — the nearest
  // vertically-scrollable ancestor, else the window. NOT table.clientHeight:
  // when the table isn't height-constrained (it scrolls with the document) that
  // equals the full content height, so PageUp/Down would jump to the list ends
  // instead of moving one screenful of rows.
  function viewportHeight(): number {
    for (let el = table.parentElement; el !== null; el = el.parentElement) {
      const overflowY = getComputedStyle(el).overflowY
      if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight) {
        return el.clientHeight
      }
    }

    return window.innerHeight
  }

  function pageRows(): number {
    // A DATA row, not simply the first one: in the grouped view row 0 of the
    // first <tbody> is the day heading, which is a different height.
    const sample = dataRows()[0]
    const rowHeight = sample?.getBoundingClientRect().height ?? 0
    // Unmeasurable row height (no rows / detached / jsdom) → sane default. Once
    // measurable, page by the visible rows clamped to ≥1 — NOT `visible ||
    // FALLBACK`, which would jump a near-empty viewport (visible 0) to 10 rows.
    if (rowHeight <= 0) {
      return FALLBACK_PAGE_ROWS
    }

    return Math.max(1, Math.floor(viewportHeight() / rowHeight) - 1)
  }

  function position(cell: Cell): [number, number] | null {
    const row = cell.parentElement
    if (!(row instanceof HTMLTableRowElement)) {
      return null
    }

    return [row.rowIndex, cell.cellIndex] // standard DOM indices: O(1), no allocation
  }

  // The cell at (r, c), clamped to the grid. A hidden cell is stepped over in
  // the direction of travel (`dir`), else towards the other side.
  function cellAt(r: number, c: number, dir: -1 | 1 = 1): Cell | undefined {
    const all = table.rows
    const row = all[Math.max(0, Math.min(all.length - 1, r))]
    if (!row) {
      return undefined
    }
    const cells = row.cells
    const start = Math.max(0, Math.min(cells.length - 1, c))
    for (const step of [dir, -dir]) {
      for (let index = start; index >= 0 && index < cells.length; index += step) {
        if (!isHiddenCell(cells[index])) {
          return cells[index]
        }
      }
    }

    return cells[start]
  }

  function setActive(cell: Cell, focus = true): void {
    // Hot path — runs on every arrow keystroke. Flip only the single current
    // roving cell and aria-current row (the bulk reset to tabindex=-1 happens
    // once per render in sync()), so arrow nav stays O(1) on large grids.
    const prevCell = table.querySelector<Cell>('th[tabindex="0"], td[tabindex="0"]')
    if (prevCell !== null && prevCell !== cell) {
      prevCell.tabIndex = -1
    }
    cell.tabIndex = 0
    const pos = position(cell)
    if (pos !== null) {
      active = pos
    }
    activeCellEl = cell
    // Remember WHICH row the cursor sits on, not only where it sat (#702). Rows
    // reorder under the grid — a saved worklog row sorts into place by start
    // time — and a coordinate then names a different record.
    activeRowId = cell.dataset.rowId ?? null
    activeColKey = cell.dataset.colKey ?? null
    const prevRow = table.querySelector('tr[aria-current="true"]')
    if (prevRow !== null && prevRow !== cell.parentElement) {
      prevRow.removeAttribute('aria-current')
    }
    cell.parentElement?.setAttribute('aria-current', 'true')
    if (focus) {
      // preventScroll: the browser's default focus-scroll jumps the viewport on
      // every arrow keystroke (jarring in the tall 35-day view); do one controlled
      // 'nearest' scroll instead, which only moves when the cell is off-screen.
      cell.focus({ preventScroll: true })
      cell.scrollIntoView({ block: 'nearest' })
    }
  }

  function focusAt(r: number, c: number, dir: -1 | 1 = 1): void {
    const cell = cellAt(r, c, dir)
    if (cell) {
      setActive(cell)
    }
  }

  // The active cell's CURRENT position: its live DOM index while it's still
  // attached — so a row inserted/removed without a gridNav re-sync (e.g. a
  // save-error row appearing beneath another row) never leaves the tracked
  // coords stale and jumps the cursor — falling back to the tracked `active`
  // only when a re-render has detached the element (sync() then restores to the
  // same logical position). Single source of truth for every nav path.
  function currentPos(): [number, number] {
    if (activeCellEl !== null && table.contains(activeCellEl)) {
      const pos = position(activeCellEl)
      if (pos !== null) {
        return pos
      }
    }

    return active
  }

  // Every data row of the grid, excluding non-data rows (e.g. a `.row-error` row
  // beneath an entry, or a day heading) so the top/bottom-edge tests and the
  // page-edge landing target track real entries. Spans ALL <tbody> elements: the
  // worklog's grouped view renders one per day, and reading only the first would
  // confine paging and the edge tests to day one.
  function dataRows(): HTMLTableRowElement[] {
    return Array.from(table.tBodies)
      .flatMap((body) => Array.from(body.rows))
      .filter((row) => !isNonDataRow(row))
  }

  // After a page change (onPageEdge), land on the last data row (came up from
  // the top via PageUp → continue upward) or the first (came down via PageDown),
  // keeping the column. The new page's rows are already in the DOM by here
  // (Solid applies the row update synchronously when the page signal changes).
  function focusPageLanding(edge: 'first' | 'last', column: number): void {
    const rows = dataRows()
    const target = edge === 'first' ? rows[0] : rows.at(-1)
    if (target === undefined) {
      return
    }
    const cell = cellAt(target.rowIndex, column)
    if (cell) {
      setActive(cell)
    }
  }

  // The next row index in a vertical direction, skipping non-data rows (see
  // isNonDataRow) — so ArrowUp/Down (and an editor's commit-move) step
  // entry-to-entry and never land on a 1-cell band/error row, which would
  // collapse the cursor's column to 0.
  function verticalStep(fromRow: number, dir: -1 | 1): number {
    let next = fromRow + dir
    while (isNonDataRow(table.rows[next])) {
      next += dir
    }
    // Ran off the end (only error rows that way) → don't move, so we never clamp
    // back onto a trailing error row and collapse the column.
    if (!table.rows[next]) {
      return fromRow
    }

    return next
  }

  // Move the active cell one step, reusing focusAt's clamping. Unlike the
  // ArrowUp handler this never calls onExit — an inline editor committing with
  // Enter on the top data row should stay in the grid, not leave it.
  function focusRelative(direction: MoveDirection): void {
    const [r, c] = currentPos()
    if (direction === 'up' || direction === 'down') {
      focusAt(verticalStep(r, direction === 'up' ? -1 : 1), c)
    } else {
      focusAt(r, c + (direction === 'left' ? -1 : 1), direction === 'left' ? -1 : 1)
    }
  }

  function sync(): void {
    table.setAttribute('role', 'grid')
    if (options.readonly) {
      table.setAttribute('aria-readonly', 'true')
    }
    // Advertise that this grid joins the page's arrow-key focus chain — i.e. it
    // can be both entered and left with the arrow keys — only when it has an
    // upward exit bridge. Grids without one (e.g. a read-only table whose
    // surrounding form owns the arrow keys) stay Tab-only, so the page never
    // lets you arrow *in* somewhere you can't arrow back *out* of.
    if (options.onExit) {
      table.setAttribute('data-arrow-nav', '')
    }
    const all = rows()
    table.setAttribute('aria-rowcount', String(all.length))
    table.setAttribute('aria-colcount', String(all[0] ? cellsOf(all[0]).length : 0))

    all.forEach((row, r) => {
      row.setAttribute('role', 'row')
      row.setAttribute('aria-rowindex', String(r + 1))
      cellsOf(row).forEach((cell, c) => {
        // A <th scope="rowgroup"> heads a group of rows (the worklog's day card),
        // not a column: stamping columnheader on it told assistive technology the
        // opposite of what it is.
        const headerRole = cell.getAttribute('scope') === 'rowgroup' ? 'rowheader' : 'columnheader'
        cell.setAttribute('role', cell.tagName === 'TH' ? headerRole : 'gridcell')
        cell.setAttribute('aria-colindex', String(c + 1))
        cell.tabIndex = -1 // bulk-reset the roving stop here (render-time); setActive then sets the one active cell
        for (const control of cell.querySelectorAll<HTMLElement>(INTERACTIVE)) {
          control.tabIndex = -1
        }
      })
    })

    // Restore the roving tab stop to the row the cursor was on, by identity —
    // rows reorder under the grid (a saved worklog row sorts into place by its
    // start time) and the old coordinates then name a different record (#702).
    // Only the ROW is resolved by id: columns do not reorder, so a cell without
    // a data-col-key (the admin grids' select and action columns) still lands on
    // its coordinate INSIDE the right row.
    const trackedRow = activeRowId !== null
      ? table.querySelector(`[data-row-id="${CSS.escape(activeRowId)}"]`)?.closest('tr') ?? null
      : null
    const byIdentity = trackedRow !== null
      ? (activeColKey !== null ? trackedRow.querySelector<Cell>(`td[data-col-key="${CSS.escape(activeColKey)}"]`) : null)
        ?? (trackedRow.cells[active[1]] as Cell | undefined)
        ?? null
      : null
    // A grid whose cells carry no data-row-id at all (the read-only Auswertung
    // table) never tracked a row, so it keeps the old coordinate behaviour — the
    // guard below is about a row that VANISHED, not about a grid without ids.
    const rowGone = activeRowId !== null && trackedRow === null
    // Re-focus only if a re-render removed the focused cell and dropped focus to
    // <body> — and never onto a foreign row. When the tracked row is gone (a temp
    // row replaced by its persisted id), the coordinate belongs to somebody else:
    // keep the tab stop there so the grid still has exactly one, but leave focus
    // out, and therefore the next keystroke too.
    // A cursor cell whose column was hidden (display:none) lost its focus too,
    // whether the browser moved activeElement to <body> or left it on the cell.
    const lostFocus = activeCellEl !== null && (
      (!table.contains(activeCellEl) && document.activeElement === document.body)
      || (isHiddenCell(activeCellEl) && (document.activeElement === document.body || activeCellEl.contains(document.activeElement)))
    )
    const located = byIdentity ?? cellAt(active[0], active[1])
    // The cursor's column was hidden: keep the row, take the nearest shown cell.
    const target = located !== undefined && isHiddenCell(located) && located.parentElement instanceof HTMLTableRowElement
      ? cellAt(located.parentElement.rowIndex, located.cellIndex)
      : located
    if (!target) {
      return
    }

    if (rowGone) {
      // The fallback cell belongs to ANOTHER record. It gets the tab stop, so the
      // grid keeps exactly one and stays reachable by Tab — but nothing else:
      // going through setActive() would hand it the cursor's identity (the next
      // sync would then focus it, which is the #702 keystroke path one render
      // later) and stamp aria-current on it, which is what Tracking reads to
      // decide which entry Alt+C clones and Alt+I describes. No row is current
      // until the user picks one.
      target.tabIndex = 0
      table.querySelector('tr[aria-current="true"]')?.removeAttribute('aria-current')
      active = position(target) ?? active

      return
    }

    setActive(target, lostFocus)
  }

  function onKeydown(event: KeyboardEvent): void {
    const target = event.target
    if (!(target instanceof HTMLElement)) {
      return
    }
    const cell = target.closest('th, td') as Cell | null
    if (cell === null || !table.contains(cell)) {
      return
    }

    // Widget mode: focus is inside a cell control.
    if (document.activeElement !== cell) {
      onControlKeydown(cell, event)

      return
    }

    if (onClipboardKey(cell, event)) {
      return
    }

    // Use the active cell's live position (see currentPos) so a row inserted/
    // removed without a re-sync can't leave the coords stale and jump the cursor.
    const [r, c] = currentPos()
    if (onNavigationKey(cell, event, r, c)) {
      event.preventDefault()
    }
  }

  // Widget mode. Escape returns to the cell; Tab/Shift+Tab move between a cell's
  // controls (Arrow keys are left to the control, e.g. an inline editor's caret).
  // Tab past the edge drops back to the cell so it leaves the grid.
  function onControlKeydown(cell: Cell, event: KeyboardEvent): void {
    // An inline editor owns Escape/Tab (commit/cancel/move) for its cell, so
    // the grid yields both keys while that cell is being edited.
    if (cell.hasAttribute('data-inline-editing')) {
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      setActive(cell)
    } else if (event.key === 'Tab') {
      tabAmongControls(cell, event)
    }
  }

  function tabAmongControls(cell: Cell, event: KeyboardEvent): void {
    const controls = Array.from(cell.querySelectorAll<HTMLElement>(INTERACTIVE))
    const i = controls.indexOf(document.activeElement as HTMLElement)
    const next = i + (event.shiftKey ? -1 : 1)
    if (i !== -1 && next >= 0 && next < controls.length) {
      event.preventDefault()
      controls[next]!.focus()
    } else if (i !== -1) {
      setActive(cell, false)
    }
  }

  // Clipboard from a focused cell (non-edit mode): Ctrl/Cmd+C copies the cell's
  // text; Ctrl/Cmd+V opens the editor seeded with the clipboard text. Returns true
  // when the key was dealt with here, so the navigation switch is skipped.
  function onClipboardKey(cell: Cell, event: KeyboardEvent): boolean {
    if (!((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey)) {
      return false
    }
    const lower = event.key.toLowerCase()
    if (lower === 'c') {
      // A real text selection copies natively (the browser's own copy of the
      // selection) — only synthesize a copy for a bare, unselected focused cell.
      if ((window.getSelection()?.toString() ?? '') === '') {
        event.preventDefault()
        copyCellText(cell)
      }

      return true
    }
    if (lower === 'v' && options.onActivate !== undefined) {
      event.preventDefault()
      void pasteIntoCell(cell)

      return true
    }

    return false
  }

  // Cell-mode keys. Returns true when the key moved/activated something, so the
  // caller claims it with preventDefault; false leaves it to the browser.
  function onNavigationKey(cell: Cell, event: KeyboardEvent, r: number, c: number): boolean {
    switch (event.key) {
      case 'ArrowRight':
        focusAt(r, c + 1)

        return true
      case 'ArrowLeft':
        focusAt(r, c - 1, -1)

        return true
      case 'ArrowDown':
        focusAt(verticalStep(r, 1), c)

        return true
      case 'ArrowUp':
        if (r === 0 && options.onExit) {
          options.onExit('up')
        } else {
          focusAt(verticalStep(r, -1), c)
        }

        return true
      case 'PageDown':
        pageDown(cell, r, c)

        return true
      case 'PageUp':
        pageUp(cell, r, c)

        return true
      case 'Home':
        focusAt(event.ctrlKey ? 0 : r, 0)

        return true
      case 'End':
        focusAt(event.ctrlKey ? table.rows.length - 1 : r, Number.MAX_SAFE_INTEGER, -1) // live row count, no per-keystroke allocation

        return true
      case 'Enter':
      case 'F2':
        activateCell(cell, event.key)

        return true
      case ' ':
        activateCellWithSpace(cell)

        return true
      default:
        return typeIntoCell(cell, event)
    }
  }

  // On the bottom data row, PageDown crosses to the next page (landing on its
  // first row); otherwise it moves a viewport of rows within the page. `cell` is
  // the focused cell (always set here), so its row is reliable — and never
  // undefined-matches an empty dataRows().
  function pageDown(cell: Cell, r: number, c: number): void {
    if (cell.parentElement === dataRows().at(-1) && options.onPageEdge?.('next')) {
      focusPageLanding('first', c)
    } else {
      focusAt(r + pageRows(), c)
    }
  }

  // On the top data row, PageUp crosses to the previous page (landing on its last
  // row, so you keep moving upward); otherwise within the page.
  function pageUp(cell: Cell, r: number, c: number): void {
    if (cell.parentElement === dataRows()[0] && options.onPageEdge?.('prev')) {
      focusPageLanding('last', c)
    } else {
      focusAt(r - pageRows(), c)
    }
  }

  // Offer the cell to an inline-edit owner first; if it opens an editor it returns
  // true and we stop here. Otherwise drop into the cell's first control (APG grid)
  // so action cells keep working unchanged.
  function activateCell(cell: Cell, key: 'Enter' | 'F2'): void {
    if (options.onActivate?.(cell, key)) {
      return
    }
    cell.querySelector<HTMLElement>(INTERACTIVE)?.focus()
  }

  // On a selectable grid, Space ticks/unticks the row (single keystroke, from any
  // cell) — this takes precedence over the default below. Otherwise Space drops
  // into the cell's control (APG) — or, on a display cell with no control, opens
  // the inline editor on its current value (no seeded space, which would read as
  // accidental input). Either way it activates the cell instead of scrolling the
  // page.
  function activateCellWithSpace(cell: Cell): void {
    if (options.onRowSelectToggle?.(cell)) {
      return
    }
    const control = cell.querySelector<HTMLElement>(INTERACTIVE)
    if (control) {
      control.focus()
    } else {
      options.onActivate?.(cell, 'type')
    }
  }

  // A printable character begins editing seeded with that character. If no editor
  // takes it, the key falls through unhandled (no preventDefault).
  function typeIntoCell(cell: Cell, event: KeyboardEvent): boolean {
    return event.key.length === 1
      && !event.ctrlKey
      && !event.metaKey
      && !event.altKey
      && options.onActivate?.(cell, 'type', event.key) === true
  }

  function onFocusin(event: FocusEvent): void {
    const target = event.target
    if (target instanceof HTMLElement) {
      const cell = target.closest('th, td') as Cell | null
      // `cell.tabIndex !== 0` alone would skip the cell that already holds the tab
      // stop — including the fallback cell a vanished row left behind, which would
      // keep the cursor pinned to a row that no longer exists and stop focus
      // restoration for good. Adopting on an identity mismatch clears that.
      const adopts = cell !== null && (cell.tabIndex !== 0 || (cell.dataset.rowId ?? null) !== activeRowId)
      if (cell !== null && adopts && table.contains(cell)) {
        setActive(cell, false)
      }
    }
  }

  // Spreadsheet clipboard from a FOCUSED CELL (non-edit mode). The copy/paste DOM
  // events only fire on an editable element or a text selection, so a focused cell
  // never receives them — Ctrl/Cmd+C/V are driven from the keystroke (see onKeydown)
  // via the async clipboard API, with an execCommand fallback for copy in non-secure
  // contexts. In edit mode the focused input handles copy/paste natively.
  function copyCellText(cell: Cell): void {
    const text = (cell.textContent ?? '').trim()
    if (navigator.clipboard?.writeText !== undefined) {
      void navigator.clipboard.writeText(text)

      return
    }
    const area = document.createElement('textarea')
    area.value = text
    area.style.cssText = 'position:fixed;top:0;opacity:0'
    document.body.appendChild(area)
    area.select()
    try { document.execCommand('copy') } catch { /* best effort */ }
    area.remove()
    cell.focus()
  }

  async function pasteIntoCell(cell: Cell): Promise<void> {
    if (navigator.clipboard?.readText === undefined) {
      return // no async clipboard (non-secure context) → can't read the clipboard
    }
    try {
      const text = await navigator.clipboard.readText()
      if (text !== '') {
        options.onActivate?.(cell, 'type', text)
      }
    } catch { /* permission denied / empty clipboard */ }
  }

  table.addEventListener('keydown', onKeydown)
  table.addEventListener('focusin', onFocusin)

  // Hand the inline-edit owner a roving handle so it can move the active cell
  // (after committing an edit) through setActive — the single writer of the
  // roving tabindex + aria-current.
  options.moveRef?.({
    move: focusRelative,
    focusActive: () => {
      const cell = cellAt(active[0], active[1])
      if (cell) {
        setActive(cell)
      }
    },
    focusCell: (rowId, colKey) => {
      const cell = table.querySelector<HTMLElement>(`td[data-row-id="${rowId}"][data-col-key="${colKey}"]`)
      if (cell !== null) {
        setActive(cell as Cell)
      }
    },
  })

  return {
    sync,
    dispose: () => {
      table.removeEventListener('keydown', onKeydown)
      table.removeEventListener('focusin', onFocusin)
      options.moveRef?.(null)
    },
  }
}

/** SolidJS directive: `<table use:gridNav={{ items, readonly, onExit }}>`. */
export function gridNav(table: HTMLTableElement, value: Accessor<GridNavOptions>): void {
  const options = value()
  const controller = setupGridNav(table, options)
  // Initial sync + reactive re-sync whenever the row data changes.
  createEffect(() => {
    options.items?.()
    options.hiddenColumns?.()
    controller.sync()
  })
  onCleanup(controller.dispose)
}

/** Imperative form for non-reactive callers (unit tests). Syncs once. */
export function enableGridNavigation(table: HTMLTableElement, options: GridNavOptions = {}): () => void {
  const controller = setupGridNav(table, options)
  controller.sync()

  return controller.dispose
}

declare module 'solid-js' {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- JSX directive augmentation
  namespace JSX {
    interface Directives {
      gridNav: GridNavOptions
    }
  }
}
