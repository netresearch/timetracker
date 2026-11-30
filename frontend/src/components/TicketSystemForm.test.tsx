/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, screen, waitFor, within } from '@solidjs/testing-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { axe } from 'vitest-axe'

import Admin from '../pages/Admin'
import { renderWithProviders } from '../test/renderWithProviders'

const getJson = vi.fn()
const postJson = vi.fn()

vi.mock('../api/client', () => {
  class MockApiError extends Error {
    constructor(public status: number, message: string) {
      super(message)
      this.name = 'ApiError'
    }
  }

  return {
    SessionExpiredError: class extends Error {},
    ApiError: MockApiError,
    apiErrorMessage: (error: unknown, fallback: string) => (error instanceof MockApiError ? error.message : fallback),
    getJson: (...args: unknown[]) => getJson(...args),
    postJson: (...args: unknown[]) => postJson(...args),
    postMultipart: vi.fn(),
  }
})

const PEM = '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----'

/** Switches a new Jira system to Cloud and fills in what Cloud needs. */
function switchToCloudAndComplete(dialog: HTMLElement): void {
  fireEvent.input(within(dialog).getByRole('combobox', { name: /Deployment type/ }), { target: { value: 'CLOUD' } })
  fireEvent.input(within(dialog).getByRole('textbox', { name: /^Name/ }), { target: { value: 'Cloud' } })
  fireEvent.input(within(dialog).getByRole('textbox', { name: /^URL/ }), { target: { value: 'https://example.atlassian.net' } })
  fireEvent.input(within(dialog).getByRole('textbox', { name: /^OAuth 2\.0 client ID/ }), { target: { value: 'id' } })
  fireEvent.input(within(dialog).getByLabelText(/^OAuth 2\.0 client secret/), { target: { value: 's' } })
}

const SERVER_ROW = { id: 6, name: 'Server Jira', type: 'JIRA', deploymentType: 'SERVER', bookTime: true, url: 'https://jira.example.com', login: 'old-login' }

function mockEndpoints(rows: Record<string, unknown>[] = [SERVER_ROW]) {
  getJson.mockImplementation((path: string) => {
    switch (path) {
      case '/getTicketSystems':
        return Promise.resolve(rows.map((ticketSystem) => ({ ticketSystem })))
      case '/getActivities':
        return Promise.resolve([{ activity: { id: 5, name: 'Dev', needsTicket: false, factor: 1 } }])
      default:
        return Promise.resolve([])
    }
  })
  postJson.mockResolvedValue({ success: true })
}

async function openDialog(button: 'Add' | 'Edit'): Promise<HTMLElement> {
  // The row's edit button is named after the row (admin_edit_row).
  const name = button === 'Add' ? 'Add' : /^Edit\b.*Server Jira/
  const utils = renderWithProviders(undefined, { route: { initialPath: '/admin/ticketsystems', path: '/admin/:entity?', component: Admin } })
  await waitFor(() => expect(utils.getByRole('gridcell', { name: 'Server Jira' })).toBeInTheDocument())
  fireEvent.click(utils.getByRole('button', { name }))

  return screen.findByRole('dialog')
}

const hintOf = (control: HTMLElement): HTMLElement => {
  const id = (control.getAttribute('aria-describedby') ?? '').split(' ').find((part) => part.endsWith('-hint'))

  return document.getElementById(id ?? '') as HTMLElement
}

beforeEach(() => localStorage.clear())

afterEach(() => {
  cleanup()
  getJson.mockReset()
  postJson.mockReset()
})

describe('ticket system dialog', () => {
  it('hides help texts by default and opens one per ⓘ button', async () => {
    mockEndpoints()
    const dialog = await openDialog('Edit')
    const url = within(dialog).getByRole('textbox', { name: /^URL/ })

    // The help is referenced even while hidden, so screen readers get it.
    expect(hintOf(url)).toHaveAttribute('hidden')
    const info = within(dialog).getByRole('button', { name: 'Help for URL' })
    expect(info).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(info)

    expect(hintOf(url)).not.toHaveAttribute('hidden')
    expect(info).toHaveAttribute('aria-expanded', 'true')
    // Only that field's help opened.
    expect(hintOf(within(dialog).getByRole('textbox', { name: /^Name/ }))).toHaveAttribute('hidden')
  })

  it('shows all help texts with the switch and remembers it', async () => {
    mockEndpoints()
    let dialog = await openDialog('Edit')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show help texts' }))

    expect(localStorage.getItem('tt-form-help')).toBe('1')
    expect(hintOf(within(dialog).getByRole('textbox', { name: /^URL/ }))).not.toHaveAttribute('hidden')
    expect(within(dialog).queryByRole('button', { name: /^Help for/ })).toBeNull()

    cleanup()
    dialog = await openDialog('Edit')

    expect(within(dialog).getByRole('checkbox', { name: 'Show help texts' })).toBeChecked()
    expect(hintOf(within(dialog).getByRole('textbox', { name: /^URL/ }))).not.toHaveAttribute('hidden')
  })

  it('follows the type and deployment type', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    // New system: Jira Server / Data Center by default.
    expect(within(dialog).getByRole('textbox', { name: /OAuth consumer key/ })).toBeInTheDocument()
    expect(within(dialog).getByRole('textbox', { name: /Private key \(PEM\)/ })).toBeInTheDocument()
    expect(within(dialog).queryByLabelText(/^OAuth 2\.0 client secret/)).toBeNull()
    expect(within(dialog).queryByRole('textbox', { name: /^Login/ })).toBeNull()

    fireEvent.input(within(dialog).getByRole('combobox', { name: /Deployment type/ }), { target: { value: 'CLOUD' } })

    expect(within(dialog).queryByRole('textbox', { name: /OAuth consumer key/ })).toBeNull()
    expect(within(dialog).getByLabelText(/^OAuth 2\.0 client secret/)).toHaveAttribute('type', 'password')
    expect(within(dialog).getByRole('textbox', { name: /Callback URL/ })).toHaveValue(`${location.origin}/jiraoauthcallback`)
    await waitFor(() => expect(dialog.querySelector('[aria-live="polite"]')).toHaveTextContent('Form updated for Jira Cloud'))

    fireEvent.input(within(dialog).getByRole('combobox', { name: /^Type/ }), { target: { value: 'OTRS' } })

    // The deployment type was changed, so it is still sent: it stays, marked as unused.
    expect(within(dialog).getByRole('combobox', { name: /Deployment type/ })).toHaveAccessibleDescription(/Not used for OTRS/)
    expect(within(dialog).queryByRole('checkbox', { name: /Time booking/ })).toBeNull()
    expect(within(dialog).queryByRole('textbox', { name: /OAuth consumer key/ })).toBeNull()
    expect(within(dialog).getByRole('textbox', { name: /Ticket URL/ })).toBeInTheDocument()
  })

  it('shows unused fields marked as such with "Show all fields"', async () => {
    mockEndpoints()
    const dialog = await openDialog('Edit')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show all fields' }))

    const login = within(dialog).getByRole('textbox', { name: /^Login/ })
    expect(login).toHaveValue('old-login')
    expect(login).toHaveAccessibleDescription(/Not used by any type/)
    expect(within(dialog).getByLabelText(/^OAuth 2\.0 client secret/)).toHaveAccessibleDescription(/Not used for Jira Server \/ Data Center/)
    expect(within(dialog).getByLabelText(/^Password/)).toHaveAttribute('type', 'password')
  })

  it('blocks the save and points at the fields a new Jira Server system still needs', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    fireEvent.input(within(dialog).getByRole('textbox', { name: /^Name/ }), { target: { value: 'New Jira' } })
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('3 fields need attention.')
    expect(postJson).not.toHaveBeenCalled()
    const url = within(dialog).getByRole('textbox', { name: /^URL/ })
    expect(url).toHaveAttribute('aria-invalid', 'true')
    expect(document.activeElement).toBe(url)

    // Typing clears that field's error.
    fireEvent.input(url, { target: { value: 'https://jira.example.com' } })
    expect(url).not.toHaveAttribute('aria-invalid')
  })

  it('keeps blank secrets on edit and sends the ones to clear', async () => {
    mockEndpoints()
    const dialog = await openDialog('Edit')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show all fields' }))
    const clearBoxes = within(dialog).getAllByRole('checkbox', { name: 'Clear stored value' })
    // One per secret field: consumer key, PEM, client secret, password, public and private key.
    expect(clearBoxes).toHaveLength(6)
    const pem = within(dialog).getByRole('textbox', { name: /Private key \(PEM\)/ })
    fireEvent.input(pem, { target: { value: 'typed by mistake' } })
    const pemClear = within(pem.closest('.ts-field') as HTMLElement).getByRole('checkbox', { name: 'Clear stored value' })
    fireEvent.click(pemClear)

    expect(pem).toBeDisabled()
    expect(pem).toHaveValue('')

    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)

    await waitFor(() => expect(postJson).toHaveBeenCalled())
    const [endpoint, payload] = postJson.mock.calls[0] as [string, Record<string, unknown>]
    expect(endpoint).toBe('/ticketsystem/save')
    expect(payload).toMatchObject({ id: 6, oauthConsumerSecret: '', oauthConsumerKey: '', clearSecrets: ['oauthConsumerSecret'], login: 'old-login' })
  })

  it('keeps a pending clear visible after "Show all fields" is turned off', async () => {
    mockEndpoints()
    const dialog = await openDialog('Edit')
    const showAll = within(dialog).getByRole('checkbox', { name: 'Show all fields' })

    fireEvent.click(showAll)
    const publicKey = within(dialog).getByRole('textbox', { name: /^Public key/ })
    fireEvent.click(within(publicKey.closest('.ts-field') as HTMLElement).getByRole('checkbox', { name: 'Clear stored value' }))
    fireEvent.click(showAll)

    // The legacy row stays, with its clear option still checked; the others go.
    const kept = within(dialog).getByRole('textbox', { name: /^Public key/ })
    expect(within(kept.closest('.ts-field') as HTMLElement).getByRole('checkbox', { name: 'Clear stored value' })).toBeChecked()
    expect(within(dialog).queryByRole('textbox', { name: /^Login/ })).toBeNull()

    // Cancelling it removes the row and the request.
    fireEvent.click(within(kept.closest('.ts-field') as HTMLElement).getByRole('checkbox', { name: 'Clear stored value' }))
    expect(within(dialog).queryByRole('textbox', { name: /^Public key/ })).toBeNull()
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    await waitFor(() => expect(postJson).toHaveBeenCalled())
    expect((postJson.mock.calls[0] as [string, Record<string, unknown>])[1]).not.toHaveProperty('clearSecrets')
  })

  it('keeps the Server key typed before a switch to Cloud on screen and saves what it shows', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    fireEvent.input(within(dialog).getByRole('textbox', { name: /OAuth consumer key/ }), { target: { value: 'server-key' } })
    fireEvent.input(within(dialog).getByRole('textbox', { name: /Private key \(PEM\)/ }), { target: { value: PEM } })
    switchToCloudAndComplete(dialog)

    expect(within(dialog).getByRole('textbox', { name: /OAuth consumer key/ })).toHaveAccessibleDescription(/Not used for Jira Cloud/)
    expect(within(dialog).getByRole('textbox', { name: /Private key \(PEM\)/ })).toHaveAccessibleDescription(/Not used for Jira Cloud/)
    expect(within(dialog).getAllByRole('button', { name: /^Discard the change to/ })).toHaveLength(2)

    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    await waitFor(() => expect(postJson).toHaveBeenCalled())
    expect((postJson.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ deploymentType: 'CLOUD', oauthConsumerKey: 'server-key', oauthConsumerSecret: PEM })
  })

  it('keeps a legacy value typed with "Show all fields" on screen after the switch is turned off', async () => {
    mockEndpoints()
    const dialog = await openDialog('Edit')
    const showAll = within(dialog).getByRole('checkbox', { name: 'Show all fields' })

    fireEvent.click(showAll)
    fireEvent.input(within(dialog).getByLabelText(/^Password/), { target: { value: 'newpw' } })
    fireEvent.click(showAll)

    expect(within(dialog).getByLabelText(/^Password/)).toHaveAccessibleDescription(/Not used by any type/)
    // The untouched legacy fields go.
    expect(within(dialog).queryByRole('textbox', { name: /^Login/ })).toBeNull()
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    await waitFor(() => expect(postJson).toHaveBeenCalled())
    expect((postJson.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ password: 'newpw' })
  })

  it('checks the format of a key typed for Server after a switch to Cloud', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    fireEvent.input(within(dialog).getByRole('textbox', { name: /Private key \(PEM\)/ }), { target: { value: 'not a key' } })
    switchToCloudAndComplete(dialog)
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)

    const pem = await within(dialog).findByRole('textbox', { name: /Private key \(PEM\)/ })
    await waitFor(() => expect(pem).toHaveAttribute('aria-invalid', 'true'))
    expect(pem).toHaveAccessibleDescription(/-----BEGIN PRIVATE KEY-----/)
    expect(postJson).not.toHaveBeenCalled()
  })

  it('discards a change to an unused field and moves focus to the type', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    fireEvent.input(within(dialog).getByRole('textbox', { name: /OAuth consumer key/ }), { target: { value: 'server-key' } })
    switchToCloudAndComplete(dialog)
    fireEvent.click(within(dialog).getByRole('button', { name: /^Discard the change to OAuth consumer key/ }))

    expect(within(dialog).queryByRole('textbox', { name: /OAuth consumer key/ })).toBeNull()
    expect(document.activeElement).toBe(within(dialog).getByRole('combobox', { name: /^Type/ }))
    expect(dialog.querySelector('[aria-live="polite"]')).toHaveTextContent('change discarded')
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    await waitFor(() => expect(postJson).toHaveBeenCalled())
    expect((postJson.mock.calls[0] as [string, Record<string, unknown>])[1]).toMatchObject({ oauthConsumerKey: '' })
  })

  it('keeps a field revealed by its error, and the focus on it, while it is corrected', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    fireEvent.input(within(dialog).getByRole('textbox', { name: /OAuth consumer key/ }), { target: { value: 'k'.repeat(101) } })
    switchToCloudAndComplete(dialog)
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)

    const key = await within(dialog).findByRole('textbox', { name: /OAuth consumer key/ })
    await waitFor(() => expect(key).toHaveAttribute('aria-invalid', 'true'))
    expect(document.activeElement).toBe(key)
    expect(postJson).not.toHaveBeenCalled()

    // The first keystroke clears the error; the row and the focus stay.
    fireEvent.input(key, { target: { value: 'k'.repeat(100) } })
    expect(key).not.toHaveAttribute('aria-invalid')
    expect(key).toBeInTheDocument()
    expect(document.activeElement).toBe(key)
    fireEvent.submit(dialog.querySelector('form') as HTMLFormElement)
    await waitFor(() => expect(postJson).toHaveBeenCalled())
  })

  it('has no clear option for a new system', async () => {
    mockEndpoints()
    const dialog = await openDialog('Add')

    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show all fields' }))

    expect(within(dialog).queryByRole('checkbox', { name: 'Clear stored value' })).toBeNull()
  })

  it('has no axe violations, with help texts and all fields shown', async () => {
    mockEndpoints()
    const dialog = await openDialog('Edit')
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show help texts' }))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'Show all fields' }))

    expect(await axe(dialog)).toHaveNoViolations()
  })
})
