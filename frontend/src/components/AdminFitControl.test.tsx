/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fireEvent, render } from '@solidjs/testing-library'
import { createSignal } from 'solid-js'
import { describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'

import { AdminFitControl } from './AdminFitControl'

function setup(initial: { checked?: boolean; hidden?: string[]; announcement?: string } = {}) {
  const [checked, setChecked] = createSignal(initial.checked ?? true)
  const [hidden, setHidden] = createSignal<string[]>(initial.hidden ?? [])
  const onToggle = vi.fn((on: boolean) => {
    setChecked(on)
    if (!on) {
      setHidden([])
    }
  })
  const view = render(() => (
    <AdminFitControl checked={checked()} onToggle={onToggle} hiddenLabels={hidden()} announcement={initial.announcement ?? ''} />
  ))

  return { ...view, onToggle, setHidden }
}

describe('AdminFitControl', () => {
  it('is a labelled native checkbox that reports the new state', () => {
    const { getByRole, onToggle } = setup()
    const checkbox = getByRole('checkbox', { name: 'Fit columns to width' }) as HTMLInputElement

    expect(checkbox.checked).toBe(true)
    fireEvent.click(checkbox)
    expect(onToggle).toHaveBeenCalledWith(false)
    expect(checkbox.checked).toBe(false)
  })

  it('shows no status while nothing is hidden', () => {
    const { queryByRole } = setup()

    expect(queryByRole('button', { name: /Hidden columns/ })).toBeNull()
  })

  it('says how many columns are hidden and lists them in a disclosure', () => {
    const { getByRole, getByText } = setup({ hidden: ['Billing', 'Subtickets'] })
    const disclosure = getByRole('button', { name: 'Hidden columns: 2' })

    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    const panel = document.getElementById(disclosure.getAttribute('aria-controls')!)!
    expect(panel).toHaveAttribute('hidden')

    fireEvent.click(disclosure)
    expect(disclosure).toHaveAttribute('aria-expanded', 'true')
    expect(panel).not.toHaveAttribute('hidden')
    expect(getByText('Billing').tagName).toBe('LI')
    // Focus moves into the panel, onto its action.
    expect(document.activeElement).toBe(getByRole('button', { name: 'Show all columns' }))
  })

  it('closes the panel with Escape and returns focus to the disclosure', () => {
    const { getByRole } = setup({ hidden: ['Billing'] })
    const disclosure = getByRole('button', { name: 'Hidden columns: 1' })
    fireEvent.click(disclosure)

    fireEvent.keyDown(getByRole('button', { name: 'Show all columns' }), { key: 'Escape' })

    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(disclosure)
  })

  it('closes the panel when keyboard focus leaves the control, so it cannot cover the focused cell', () => {
    const { getByRole } = setup({ hidden: ['Billing'] })
    const outside = document.createElement('button')
    document.body.append(outside)
    const disclosure = getByRole('button', { name: 'Hidden columns: 1' })
    fireEvent.click(disclosure)

    outside.focus() // Tab out of the toolbar into the grid

    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })

  it('closes the panel on a click outside it', () => {
    const { getByRole } = setup({ hidden: ['Billing'] })
    const disclosure = getByRole('button', { name: 'Hidden columns: 1' })
    fireEvent.click(disclosure)

    fireEvent.click(document.body)

    expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  })

  it('"Show all columns" switches the setting off and returns focus to the checkbox', () => {
    const { getByRole, queryByRole, onToggle } = setup({ hidden: ['Billing'] })
    fireEvent.click(getByRole('button', { name: 'Hidden columns: 1' }))

    fireEvent.click(getByRole('button', { name: 'Show all columns' }))

    expect(onToggle).toHaveBeenCalledWith(false)
    const checkbox = getByRole('checkbox', { name: 'Fit columns to width' }) as HTMLInputElement
    expect(checkbox.checked).toBe(false)
    expect(document.activeElement).toBe(checkbox)
    expect(queryByRole('button', { name: /Hidden columns/ })).toBeNull()
  })

  it('hands focus to the checkbox when the open panel goes away because nothing is hidden any more', () => {
    const { getByRole, setHidden } = setup({ hidden: ['Billing'] })
    fireEvent.click(getByRole('button', { name: 'Hidden columns: 1' }))
    expect(document.activeElement).toBe(getByRole('button', { name: 'Show all columns' }))

    setHidden([]) // e.g. the window got wider

    expect(document.activeElement).toBe(getByRole('checkbox', { name: 'Fit columns to width' }))
  })

  it('hands focus to the checkbox when the closed disclosure goes away while it has focus', () => {
    const { getByRole, setHidden } = setup({ hidden: ['Billing'] })
    const disclosure = getByRole('button', { name: 'Hidden columns: 1' })
    fireEvent.click(disclosure)
    fireEvent.keyDown(getByRole('button', { name: 'Show all columns' }), { key: 'Escape' })
    expect(document.activeElement).toBe(disclosure)

    setHidden([]) // a resize makes every column fit

    expect(document.activeElement).toBe(getByRole('checkbox', { name: 'Fit columns to width' }))
  })

  it('keeps a polite live region mounted for announcements', () => {
    const { getByRole } = setup({ announcement: 'All columns visible' })
    const region = getByRole('status')

    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(region).toHaveTextContent('All columns visible')
  })

  it('has no axe violations with the panel open', async () => {
    const { container, getByRole } = setup({ hidden: ['Billing', 'Subtickets'] })
    fireEvent.click(getByRole('button', { name: 'Hidden columns: 2' }))

    expect(await axe(container)).toHaveNoViolations()
  })
})
