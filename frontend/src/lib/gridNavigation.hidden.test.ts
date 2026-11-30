/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createRoot, createSignal } from 'solid-js'
import { afterEach, describe, expect, it } from 'vitest'

import { enableGridNavigation, gridNav, type GridMoveHandle } from './gridNavigation'

// Columns hidden by the admin grids' "fit columns to width" (#1027) carry
// data-col-hidden and are display:none: the cursor must step over them.

function key(el: Element, k: string, init: KeyboardEventInit = {}): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...init }))
}

/** Two identical rows; `[text, hidden]` per cell. */
function build(cells: [string, boolean][]): { table: HTMLTableElement; handle: () => GridMoveHandle; cleanup: () => void } {
  const table = document.createElement('table')
  table.className = 'data-table'
  const body = table.createTBody()
  for (let r = 0; r < 2; r += 1) {
    const row = body.insertRow()
    for (const [text, hidden] of cells) {
      const cell = row.insertCell()
      cell.textContent = text
      if (hidden) {
        cell.setAttribute('data-col-hidden', '')
      }
    }
  }
  document.body.append(table)
  let moveHandle: GridMoveHandle | null = null
  const cleanup = enableGridNavigation(table, { moveRef: (handle) => { moveHandle = handle } })

  return { table, handle: () => moveHandle!, cleanup }
}

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  document.body.replaceChildren()
})

describe('gridNav and hidden columns', () => {
  it('steps over a hidden cell with ArrowRight and ArrowLeft', () => {
    const grid = build([['A', false], ['B', true], ['C', false]])
    cleanup = grid.cleanup
    const first = grid.table.rows[0]!.cells[0]!
    first.focus()

    key(first, 'ArrowRight')
    expect(document.activeElement?.textContent).toBe('C')

    key(document.activeElement!, 'ArrowLeft')
    expect(document.activeElement?.textContent).toBe('A')
  })

  it('lands End on the last shown cell when the last column is hidden', () => {
    const grid = build([['A', false], ['B', false], ['C', true]])
    cleanup = grid.cleanup
    const first = grid.table.rows[0]!.cells[0]!
    first.focus()

    key(first, 'End')

    expect(document.activeElement?.textContent).toBe('B')
  })

  it('steps over a hidden cell when an editor moves the cursor', () => {
    const grid = build([['A', false], ['B', true], ['C', false]])
    cleanup = grid.cleanup
    grid.table.rows[1]!.cells[0]!.focus()

    grid.handle().move('right')

    expect(document.activeElement).toBe(grid.table.rows[1]!.cells[2])
  })

  it('moves focus to the neighbouring cell when the focused cell\'s column is hidden after mount', () => {
    const grid = build([['A', false], ['B', false], ['C', false]])
    grid.cleanup() // drive the reactive directive instead of the one-shot form
    const [hiddenKey, setHiddenKey] = createSignal('')
    let dispose = (): void => undefined
    createRoot((disposeRoot) => {
      dispose = disposeRoot
      gridNav(grid.table, () => ({ hiddenColumns: hiddenKey }))
    })
    cleanup = dispose
    const middle = grid.table.rows[1]!.cells[1]!
    middle.focus()
    key(middle, 'ArrowLeft')
    key(document.activeElement!, 'ArrowRight')
    expect(document.activeElement).toBe(middle)

    // "Fit columns to width" hides the column: display:none drops the focus.
    for (const row of Array.from(grid.table.rows)) {
      row.cells[1]!.setAttribute('data-col-hidden', '')
    }
    middle.blur()
    setHiddenKey('B')

    // The next shown cell in reading direction takes the cursor.
    expect(document.activeElement).toBe(grid.table.rows[1]!.cells[2])
    expect(grid.table.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
  })

  it('hands focus on when a control inside the focused cell is hidden', () => {
    const grid = build([['A', false], ['B', false], ['C', false]])
    grid.cleanup()
    const button = document.createElement('button')
    button.textContent = 'sort'
    grid.table.rows[0]!.cells[1]!.append(button)
    const [hiddenKey, setHiddenKey] = createSignal('')
    let dispose = (): void => undefined
    createRoot((disposeRoot) => {
      dispose = disposeRoot
      gridNav(grid.table, () => ({ hiddenColumns: hiddenKey }))
    })
    cleanup = dispose
    grid.table.rows[0]!.cells[1]!.focus()
    button.focus() // e.g. Enter on a header cell focuses its sort button

    for (const row of Array.from(grid.table.rows)) {
      row.cells[1]!.setAttribute('data-col-hidden', '')
    }
    setHiddenKey('B')

    expect(document.activeElement).toBe(grid.table.rows[0]!.cells[2])
  })

  it('never leaves the roving tab stop on a hidden cell', () => {
    const grid = build([['A', true], ['B', false], ['C', false]])
    cleanup = grid.cleanup

    const stops = grid.table.querySelectorAll('[tabindex="0"]')
    expect(stops).toHaveLength(1)
    expect(stops[0]?.textContent).toBe('B')
  })
})
