/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createSignal, onCleanup, onMount, Show } from 'solid-js'
import { Portal } from 'solid-js/web'

/** Whether a grid cell (or a chip label inside it) cuts its content off. */
function isTruncated(cell: HTMLElement): boolean {
  if (cell.scrollWidth > cell.clientWidth + 1) {
    return true
  }

  return Array.from(cell.querySelectorAll<HTMLElement>('.tag-label')).some((label) => label.scrollWidth > label.clientWidth + 1)
}

/**
 * Shows the full value of a truncated admin grid cell (#1027) on pointer hover
 * AND keyboard focus. Esc dismisses it, the pointer can move onto it without it
 * closing (WCAG 1.4.13), and it is aria-hidden: assistive technology reads the
 * full value from the cell itself. Portalled to <body> so the grid's scroll
 * container cannot clip it.
 */
export function CellOverflowTip(props: Readonly<{
  /** Cells that may carry a tip (`td[data-col-key]` inside this grid). */
  cellSelector: string
  /** The full display text of a cell, e.g. chip labels joined with ", ". */
  textFor: (cell: HTMLElement) => string
}>) {
  const [text, setText] = createSignal('')
  const [position, setPosition] = createSignal({ left: 0, top: 0 })
  // The tip lies over the next row. It lets clicks through to that row unless
  // its own content has to be scrolled (a very long value), when it needs the pointer.
  const [interactive, setInteractive] = createSignal(false)
  let tip: HTMLDivElement | undefined
  let current: HTMLElement | null = null
  // A cell whose tip was dismissed with Escape: it stays dismissed until the
  // pointer leaves that cell (WCAG 1.4.13, dismissible), so a small pointer
  // movement inside the cell does not bring the tip back over the next row.
  let dismissed: HTMLElement | null = null

  function hide(): void {
    current = null
    setText('')
  }

  function place(cell: HTMLElement): void {
    const rect = cell.getBoundingClientRect()
    const width = tip?.offsetWidth ?? 0
    const height = tip?.offsetHeight ?? 0
    // Overlap the cell's edge by a pixel: a gap would lie over the next row, and
    // a pointer crossing it would re-target the tip before reaching it (1.4.13).
    let top = rect.bottom - 1
    if (top + height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - height + 1)
    }
    setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top })
    setInteractive(tip !== undefined && tip.scrollHeight > tip.clientHeight + 1)
  }

  // Whether the pointer is over the tip. Decided from coordinates, not from the
  // event target: the tip normally lets the pointer through to the row beneath.
  function pointerOnTip(event: MouseEvent): boolean {
    if (tip === undefined || current === null) {
      return false
    }
    const box = tip.getBoundingClientRect()

    return event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom
  }

  // A focused cell scrolled out of the grid's visible area takes its tip along.
  function cellVisible(cell: HTMLElement): boolean {
    const area = cell.closest('.table-scroll')?.getBoundingClientRect()
    const rect = cell.getBoundingClientRect()

    return area === undefined || (rect.bottom > area.top && rect.top < area.bottom && rect.right > area.left && rect.left < area.right)
  }

  function show(cell: HTMLElement): void {
    if (cell.hasAttribute('data-inline-editing') || !isTruncated(cell)) {
      hide()

      return
    }
    const value = props.textFor(cell).trim()
    if (value === '') {
      hide()

      return
    }
    current = cell
    setText(value)
    place(cell) // after the text is in, so the tip's own size is known
  }

  const cellOf = (target: EventTarget | null): HTMLElement | null =>
    target instanceof Element ? target.closest<HTMLElement>(props.cellSelector) : null

  onMount(() => {
    const onMove = (event: MouseEvent): void => {
      if (pointerOnTip(event)) {
        return // the pointer moved onto the tip: keep it (1.4.13 hoverable)
      }
      const cell = cellOf(event.target)
      if (cell !== dismissed) {
        dismissed = null
      }
      if (cell !== null) {
        if (cell !== current && cell !== dismissed) {
          show(cell)
        }
      } else if (current !== null && !(document.activeElement instanceof Element && current.contains(document.activeElement))) {
        hide()
      }
    }
    const onFocusIn = (event: FocusEvent): void => {
      const cell = cellOf(event.target)
      if (cell !== null) {
        show(cell)
      } else {
        hide()
      }
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && current !== null) {
        dismissed = current
        hide()
      }
    }
    const onScroll = (): void => {
      if (current === null) {
        return
      }
      if (cellVisible(current)) {
        place(current)
      } else {
        hide()
      }
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('focusin', onFocusIn)
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('scroll', onScroll, true)
    onCleanup(() => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('focusin', onFocusIn)
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('scroll', onScroll, true)
    })
  })

  return (
    <Portal>
      <Show when={text() !== ''}>
        <div
          ref={(el) => { tip = el }}
          class="cell-full-tip"
          aria-hidden="true"
          style={{ left: `${position().left}px`, top: `${position().top}px`, 'pointer-events': interactive() ? 'auto' : 'none' }}
        >
          {text()}
        </div>
      </Show>
    </Portal>
  )
}
