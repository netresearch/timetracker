/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest'

import { adminEntities } from './entities'
import {
  carriesSomething,
  comboOf,
  contextOf,
  isRequiredNow,
  isShown,
  TICKET_SYSTEM_COMBOS,
  TICKET_SYSTEM_FIELDS,
  ticketSystemPayload,
  validateTicketSystem,
  type TicketSystemCombo,
} from './ticketSystemForm'
import type { FormValues } from './types'

const descriptor = adminEntities().find((entity) => entity.key === 'ticketsystems')!

const TYPE_OF: Record<TicketSystemCombo, { type: string; deploymentType: string }> = {
  'JIRA/SERVER': { type: 'JIRA', deploymentType: 'SERVER' },
  'JIRA/CLOUD': { type: 'JIRA', deploymentType: 'CLOUD' },
  OTRS: { type: 'OTRS', deploymentType: 'SERVER' },
  FRESHDESK: { type: 'FRESHDESK', deploymentType: 'SERVER' },
}

/** A stored row as /getTicketSystems returns it (secrets stripped). */
function storedRow(combo: TicketSystemCombo): Record<string, unknown> {
  return {
    id: 7, name: 'Stored system', ...TYPE_OF[combo], url: 'https://jira.example.com', ticketUrl: 'https://jira.example.com/browse/%s',
    bookTime: true, login: 'legacy-login', oauth2ClientId: 'client-id', cloudId: 'cloud-1', syncDefaultActivity: 3, sync_default_activity: 3,
  }
}

function formFor(combo: TicketSystemCombo, mode: 'new' | 'edit'): FormValues {
  return mode === 'new' ? { ...descriptor.toForm(null), ...TYPE_OF[combo] } : descriptor.toForm(storedRow(combo))
}

function shownKeys(values: FormValues, showAll = false): string[] {
  return TICKET_SYSTEM_FIELDS.filter((field) => isShown(field, comboOf(values), contextOf(values), showAll)).map((field) => field.key)
}

function requiredKeys(values: FormValues): string[] {
  return TICKET_SYSTEM_FIELDS.filter((field) => isRequiredNow(field, comboOf(values), contextOf(values))).map((field) => field.key)
}

// The approved matrix of the click dummy (#1025): what each combination shows
// and requires. Copied, not derived from the module under test.
const GENERAL_JIRA = ['name', 'type', 'deploymentType', 'url', 'ticketUrl', 'bookTime']
const EXPECTED_SHOWN: Record<TicketSystemCombo, Record<'new' | 'edit', string[]>> = {
  'JIRA/SERVER': {
    new: [...GENERAL_JIRA, 'oauthConsumerKey', 'oauthConsumerSecret', 'sync_default_activity'],
    edit: [...GENERAL_JIRA, 'oauthConsumerKey', 'oauthConsumerSecret', 'sync_default_activity'],
  },
  'JIRA/CLOUD': {
    new: [...GENERAL_JIRA, 'callbackUrl', 'oauth2ClientId', 'oauth2ClientSecret', 'sync_default_activity'],
    edit: [...GENERAL_JIRA, 'callbackUrl', 'oauth2ClientId', 'oauth2ClientSecret', 'cloudId', 'sync_default_activity'],
  },
  OTRS: { new: ['name', 'type', 'url', 'ticketUrl'], edit: ['name', 'type', 'url', 'ticketUrl'] },
  FRESHDESK: { new: ['name', 'type', 'url', 'ticketUrl'], edit: ['name', 'type', 'url', 'ticketUrl'] },
}
const EXPECTED_REQUIRED: Record<TicketSystemCombo, Record<'new' | 'edit', string[]>> = {
  // On edit the stored deployment type's secrets exist, so blank keeps them.
  'JIRA/SERVER': { new: ['name', 'type', 'deploymentType', 'url', 'oauthConsumerKey', 'oauthConsumerSecret'], edit: ['name', 'type', 'deploymentType', 'url'] },
  'JIRA/CLOUD': { new: ['name', 'type', 'deploymentType', 'url', 'oauth2ClientId', 'oauth2ClientSecret'], edit: ['name', 'type', 'deploymentType', 'url', 'oauth2ClientId'] },
  OTRS: { new: ['name', 'type'], edit: ['name', 'type'] },
  FRESHDESK: { new: ['name', 'type'], edit: ['name', 'type'] },
}

const MATRIX = TICKET_SYSTEM_COMBOS.flatMap((combo) => (['new', 'edit'] as const).map((mode) => [combo, mode] as const))

describe('ticket system form: visibility matrix', () => {
  it.each(MATRIX)('%s (%s) shows exactly the fields it uses', (combo, mode) => {
    const values = formFor(combo, mode)

    expect(comboOf(values)).toBe(combo)
    expect(shownKeys(values)).toEqual(EXPECTED_SHOWN[combo][mode])
  })

  it.each(MATRIX)('%s (%s) requires exactly the fields it needs', (combo, mode) => {
    expect(requiredKeys(formFor(combo, mode))).toEqual(EXPECTED_REQUIRED[combo][mode])
  })

  it.each(MATRIX)('%s (%s) shows every field with "Show all fields"', (combo, mode) => {
    const every = TICKET_SYSTEM_FIELDS.map((field) => field.key)
    // The resolved cloud ID only exists for a stored record.
    const expected = mode === 'edit' ? every : every.filter((key) => key !== 'cloudId')

    expect(shownKeys(formFor(combo, mode), true)).toEqual(expected)
  })

  it.each(TICKET_SYSTEM_COMBOS)('%s never shows the legacy login, password and key columns by default', (combo) => {
    for (const mode of ['new', 'edit'] as const) {
      expect(shownKeys(formFor(combo, mode))).not.toEqual(expect.arrayContaining(['login']))
      expect(shownKeys(formFor(combo, mode)).filter((key) => ['login', 'password', 'publicKey', 'privateKey'].includes(key))).toEqual([])
    }
  })

  it('requires the other deployment type\'s secrets after a switch on edit', () => {
    const values = { ...descriptor.toForm(storedRow('JIRA/SERVER')), deploymentType: 'CLOUD' }

    expect(requiredKeys(values)).toEqual(['name', 'type', 'deploymentType', 'url', 'oauth2ClientId', 'oauth2ClientSecret'])
  })

  it('opens a stored system without a known type as Jira Server whose secrets are stored', () => {
    // /getTicketSystems emits '' for an empty or unknown type (TicketSystemType::UNKNOWN).
    const values = descriptor.toForm({ ...storedRow('OTRS'), type: '' })

    expect(comboOf(values)).toBe('JIRA/SERVER')
    expect(requiredKeys(values)).toEqual(['name', 'type', 'deploymentType', 'url'])
    // What the dialog shows is what it saves.
    expect(descriptor.toPayload(values).type).toBe('JIRA')
  })

  it('shows a field the combination does not use while it carries something the save acts on', () => {
    const initial = formFor('JIRA/SERVER', 'new')
    const login = TICKET_SYSTEM_FIELDS.find((field) => field.key === 'login')!
    const bookTime = TICKET_SYSTEM_FIELDS.find((field) => field.key === 'bookTime')!
    const shownWith = (values: FormValues, errors: Record<string, string> = {}) => TICKET_SYSTEM_FIELDS
      .filter((field) => isShown(field, comboOf(values), contextOf(values), false, carriesSomething(field, values, initial, errors)))
      .map((field) => field.key)

    // A typed value, a pending clear and an error each keep the row.
    expect(shownWith({ ...initial, login: 'typed' })).toContain('login')
    expect(shownWith({ ...initial, clearSecrets: ['password'] })).toContain('password')
    expect(shownWith(initial, { publicKey: 'too long' })).toContain('publicKey')
    // Back at the loaded value, it goes again.
    expect(shownWith({ ...initial, login: '' })).not.toContain('login')
    // Time booking is sent as false for OTRS whatever the checkbox says.
    expect(carriesSomething(bookTime, { ...initial, type: 'OTRS', bookTime: true }, initial, {})).toBe(false)
    expect(carriesSomething(login, { ...initial, login: 'typed' }, initial, {})).toBe(true)
  })

  it('treats an unknown or empty stored type as Jira Server', () => {
    expect(comboOf({ type: '', deploymentType: '' })).toBe('JIRA/SERVER')
    expect(comboOf({ type: 'JIRA', deploymentType: 'anything' })).toBe('JIRA/SERVER')
  })
})

describe('ticket system form: validation', () => {
  const PEM = '-----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY-----'

  it('lists every missing field of a new Jira Server system', () => {
    const values = formFor('JIRA/SERVER', 'new')

    expect(Object.keys(validateTicketSystem(values, values)).sort()).toEqual(['name', 'oauthConsumerKey', 'oauthConsumerSecret', 'url'])
  })

  it('lists every missing field of a new Jira Cloud system', () => {
    const values = formFor('JIRA/CLOUD', 'new')

    expect(Object.keys(validateTicketSystem(values, values)).sort()).toEqual(['name', 'oauth2ClientId', 'oauth2ClientSecret', 'url'])
  })

  it('accepts a complete new Jira Server system', () => {
    const values = { ...formFor('JIRA/SERVER', 'new'), name: 'Jira', url: 'https://jira.example.com', oauthConsumerKey: 'tt', oauthConsumerSecret: PEM }

    expect(validateTicketSystem(values, values)).toEqual({})
  })

  it('accepts a new OTRS system with a name only', () => {
    const values = { ...formFor('OTRS', 'new'), name: 'OTRS' }

    expect(validateTicketSystem(values, values)).toEqual({})
  })

  it('rejects a PKCS#1 key with the conversion command and any other non-PEM text', () => {
    const base = { ...formFor('JIRA/SERVER', 'new'), name: 'Jira', url: 'https://jira.example.com', oauthConsumerKey: 'tt' }

    expect(validateTicketSystem({ ...base, oauthConsumerSecret: '-----BEGIN RSA PRIVATE KEY-----\nx' }, base).oauthConsumerSecret).toContain('openssl pkcs8')
    expect(validateTicketSystem({ ...base, oauthConsumerSecret: 'secret' }, base).oauthConsumerSecret).toContain('-----BEGIN PRIVATE KEY-----')
    // A key file path on the server is what JiraOAuthApiService also accepts.
    expect(validateTicketSystem({ ...base, oauthConsumerSecret: '/etc/timetracker/jira.pem' }, base)).toEqual({})
    // Leading whitespace from a paste is trimmed before the check (and on save).
    expect(validateTicketSystem({ ...base, oauthConsumerSecret: `\n${PEM}` }, base)).toEqual({})
  })

  it('limits the consumer key to its 100-character column', () => {
    const base = { ...formFor('JIRA/SERVER', 'new'), name: 'Jira', url: 'https://jira.example.com', oauthConsumerSecret: PEM }

    expect(validateTicketSystem({ ...base, oauthConsumerKey: 'k'.repeat(101) }, base).oauthConsumerKey).toBeDefined()
    expect(validateTicketSystem({ ...base, oauthConsumerKey: 'k'.repeat(100) }, base)).toEqual({})
  })

  it('holds every text field to its database column', () => {
    const base = { ...formFor('JIRA/CLOUD', 'new'), name: 'Cloud', url: 'https://example.atlassian.net', oauth2ClientId: 'id', oauth2ClientSecret: 's' }

    expect(validateTicketSystem({ ...base, name: 'n'.repeat(32) }, base).name).toBeDefined()
    expect(validateTicketSystem({ ...base, name: 'n'.repeat(31) }, base)).toEqual({})
    expect(validateTicketSystem({ ...base, url: `https://${'u'.repeat(250)}` }, base).url).toBeDefined()
    expect(validateTicketSystem({ ...base, oauth2ClientSecret: 's'.repeat(256) }, base).oauth2ClientSecret).toBeDefined()
    // Secrets are sent as typed, so the limit counts surrounding spaces too.
    expect(validateTicketSystem({ ...base, oauth2ClientSecret: `${'s'.repeat(255)} ` }, base).oauth2ClientSecret).toBeDefined()
    // Trimmed fields are measured as sent.
    expect(validateTicketSystem({ ...base, name: `${'n'.repeat(31)} ` }, base)).toEqual({})
    // A legacy column typed with "Show all fields" is hidden by the matrix, but still checked.
    expect(validateTicketSystem({ ...base, login: 'l'.repeat(64) }, base).login).toBeDefined()
    expect(validateTicketSystem({ ...base, login: 'l'.repeat(63) }, base)).toEqual({})
  })

  it('needs %s exactly once in a ticket URL', () => {
    const base = { ...formFor('OTRS', 'new'), name: 'OTRS' }

    expect(validateTicketSystem({ ...base, ticketUrl: 'https://otrs/%s/%s' }, base).ticketUrl).toBeDefined()
    expect(validateTicketSystem({ ...base, ticketUrl: 'https://otrs/ticket' }, base).ticketUrl).toBeDefined()
    expect(validateTicketSystem({ ...base, ticketUrl: 'https://otrs/%s' }, base)).toEqual({})
  })

  it('does not check the fields the combination does not use while they keep their loaded value', () => {
    const values = { ...formFor('OTRS', 'new'), name: 'OTRS', oauthConsumerSecret: 'not a key', oauthConsumerKey: '', oauth2ClientId: '' }

    expect(validateTicketSystem(values, values)).toEqual({})
  })

  it('checks the format of a changed field the combination does not use, but never requires it', () => {
    const initial = formFor('JIRA/SERVER', 'new')
    const cloud = { ...initial, deploymentType: 'CLOUD', name: 'Cloud', url: 'https://example.atlassian.net', oauth2ClientId: 'id', oauth2ClientSecret: 's' }

    expect(validateTicketSystem({ ...cloud, oauthConsumerSecret: 'not a key' }, initial)).toEqual({ oauthConsumerSecret: expect.stringContaining('-----BEGIN PRIVATE KEY-----') })
    // The consumer key is shown because it changed; the Server key is not required for Cloud.
    expect(validateTicketSystem({ ...cloud, oauthConsumerKey: 'k' }, initial)).toEqual({})
  })

  it('keeps a stored record saveable when its unchanged values predate the rules', () => {
    const initial = descriptor.toForm({ ...storedRow('JIRA/CLOUD'), url: '', ticketUrl: 'https://jira/browse/', oauth2ClientId: '' })

    expect(validateTicketSystem({ ...initial }, initial)).toEqual({})
    // Changing such a value checks it again.
    expect(validateTicketSystem({ ...initial, url: 'jira' }, initial).url).toBeDefined()
  })

  it('checks unchanged values again once the type changes', () => {
    const initial = descriptor.toForm({ ...storedRow('OTRS'), url: '' })

    expect(validateTicketSystem({ ...initial, type: 'JIRA' }, initial).url).toBeDefined()
  })
})

describe('ticket system form: payload', () => {
  it.each(TICKET_SYSTEM_COMBOS)('an untouched %s edit sends the stored non-secret values back unchanged', (combo) => {
    const row = storedRow(combo)
    const payload = descriptor.toPayload(descriptor.toForm(row))

    expect(payload).toMatchObject({
      id: 7, name: row.name, type: row.type, deploymentType: row.deploymentType, url: row.url, ticketUrl: row.ticketUrl,
      login: 'legacy-login', oauth2ClientId: 'client-id', syncDefaultActivityId: 3,
      // Secrets go out blank, which the backend reads as "keep".
      password: '', publicKey: '', privateKey: '', oauthConsumerKey: '', oauthConsumerSecret: '', oauth2ClientSecret: '',
    })
  })

  it('never sends the dialog context keys or an empty clear list', () => {
    const payload = descriptor.toPayload(descriptor.toForm(storedRow('JIRA/CLOUD')))

    for (const key of ['storedType', 'storedDeploymentType', 'cloudId', 'clearSecrets', 'sync_default_activity']) {
      expect(payload).not.toHaveProperty(key)
    }
  })

  it('sends the secrets to clear on edit, and only known secrets', () => {
    const values = { ...descriptor.toForm(storedRow('JIRA/SERVER')), clearSecrets: ['password', 'name', 'oauthConsumerSecret'] }

    expect(ticketSystemPayload(values).clearSecrets).toEqual(['password', 'oauthConsumerSecret'])
  })

  it('never sends a clear list for a new system', () => {
    const values = { ...descriptor.toForm(null), clearSecrets: ['password'] }

    expect(ticketSystemPayload(values)).not.toHaveProperty('clearSecrets')
  })

  it('keeps id 0 for a new system', () => {
    expect(descriptor.toPayload(descriptor.toForm(null)).id).toBe(0)
  })

  it('turns time booking off for OTRS and Freshdesk but keeps the hidden Jira settings', () => {
    const values = { ...descriptor.toForm(storedRow('JIRA/CLOUD')), type: 'OTRS' }
    const payload = ticketSystemPayload(values)

    expect(payload.bookTime).toBe(false)
    // Switching back to Jira later loses nothing.
    expect(payload).toMatchObject({ deploymentType: 'CLOUD', oauth2ClientId: 'client-id' })
  })

  it('trims identifiers, URLs and the key, but not the client secret', () => {
    const values = { ...descriptor.toForm(null), name: ' Jira ', url: ' https://jira ', oauthConsumerSecret: '\n-----BEGIN PRIVATE KEY-----\n', oauth2ClientSecret: ' s ' }
    const payload = ticketSystemPayload(values)

    expect(payload).toMatchObject({ name: 'Jira', url: 'https://jira', oauthConsumerSecret: '-----BEGIN PRIVATE KEY-----', oauth2ClientSecret: ' s ' })
  })
})
