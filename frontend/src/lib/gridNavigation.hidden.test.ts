/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it } from 'vitest'

import { enableGridNavigation, type GridMoveHandle } from './gridNavigation'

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

  it('never leaves the roving tab stop on a hidden cell', () => {
    const grid = build([['A', true], ['B', false], ['C', false]])
    cleanup = grid.cleanup

    const stops = grid.table.querySelectorAll('[tabindex="0"]')
    expect(stops).toHaveLength(1)
    expect(stops[0]?.textContent).toBe('B')
  })
})
