/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MemoryRouter, Route } from '@solidjs/router'
import { cleanup, fireEvent, render, waitFor } from '@solidjs/testing-library'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'

const postJson = vi.fn<(...args: unknown[]) => Promise<unknown>>(() => Promise.resolve({ success: true }))

vi.mock('../api/client', () => ({
  postJson: (...args: unknown[]) => postJson(...args),
}))

const { LegacyPasskeyNotice } = await import('./LegacyPasskeyNotice')
const { setLegacyPasskeyNotice } = await import('../lib/legacyPasskeyNotice')

function renderNotice() {
  return render(() => (
    <MemoryRouter root={() => <main id="main-content" tabindex="-1"><LegacyPasskeyNotice /></main>}>
      <Route path="*" component={() => null} />
    </MemoryRouter>
  ))
}

afterEach(() => {
  cleanup()
  setLegacyPasskeyNotice(null)
  postJson.mockClear()
})

describe('LegacyPasskeyNotice', () => {
  it('renders nothing without a notice (a passkey of the current RP ID)', () => {
    const { container } = renderNotice()

    expect(container.querySelector('.legacy-passkey-notice')).toBeNull()
  })

  it('names the old host and the deadline and links to the passkey settings', async () => {
    setLegacyPasskeyNotice({ rpId: 'tt.example.com', deadline: '2026-12-31' })

    const { container, getByRole } = renderNotice()

    const notice = container.querySelector('.legacy-passkey-notice')
    expect(notice).toHaveTextContent('Your passkey still belongs to tt.example.com and only works until 2026-12-31.')
    expect(getByRole('link', { name: 'Settings → Security' })).toHaveAttribute('href', '/settings/security')
    expect(await axe(container)).toHaveNoViolations()
  })

  it('reads correctly without a deadline', () => {
    setLegacyPasskeyNotice({ rpId: 'tt.example.com', deadline: null })

    const { container } = renderNotice()

    expect(container.querySelector('.legacy-passkey-notice')).toHaveTextContent('stops working when that address is switched off')
  })

  it('hides the notice and tells the server when dismissed', async () => {
    setLegacyPasskeyNotice({ rpId: 'tt.example.com', deadline: '2026-12-31' })
    const { container, getByRole } = renderNotice()

    fireEvent.click(getByRole('button', { name: 'Hide for this session' }))

    await waitFor(() => expect(container.querySelector('.legacy-passkey-notice')).toBeNull())
    // The button disappears with the notice: focus goes to the page region, not <body>.
    expect(document.activeElement).toBe(container.querySelector('#main-content'))
    expect(postJson).toHaveBeenCalledWith('/settings/security/passkeys/legacy-notice/dismiss', {})
  })
})
