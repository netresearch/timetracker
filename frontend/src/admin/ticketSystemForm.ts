/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * Field model of the ticket-system dialog (#1025): which field each type and
 * deployment type needs, what is required, and the client-side checks. Kept
 * free of rendering so the visibility matrix can be tested on its own.
 *
 * Visibility follows what the running backend reads: JiraOAuthApiService for
 * Jira Server / Data Center (consumer key + the RSA private key, which it
 * reads from the oauth_consumer_secret column), JiraCloudApiService for Jira
 * Cloud (OAuth 2.0 client id + secret). OTRS and Freshdesk have no integration;
 * only name, ticket URL and an informational URL apply. login, password,
 * public_key and private_key have no live reader and are shown only with
 * "Show all fields".
 */

import { str } from '../lib/coerce'
import { m } from '../paraglide/messages.js'
import type { FormValues } from './types'

export type TicketSystemCombo = 'JIRA/SERVER' | 'JIRA/CLOUD' | 'OTRS' | 'FRESHDESK'

export const TICKET_SYSTEM_COMBOS: readonly TicketSystemCombo[] = ['JIRA/SERVER', 'JIRA/CLOUD', 'OTRS', 'FRESHDESK']

export type FieldVisibility = 'required' | 'optional' | 'readonly' | 'hidden'

export type TicketSystemGroup = 'general' | 'auth-server' | 'auth-cloud' | 'sync' | 'legacy'

export type TicketSystemControl = 'text' | 'password' | 'textarea' | 'select' | 'checkbox' | 'readonly'

export interface TicketSystemField {
  key: string
  group: TicketSystemGroup
  control: TicketSystemControl
  /** Stripped from the list payload; blank on save keeps the stored value. */
  secret?: boolean
  /** Database column limit (sql/full.sql); the backend does not check it, so
   *  an over-long value would fail the save with a database error. */
  max?: number
  /** Only offered when editing an existing record. */
  editOnly?: boolean
  /** Not read by any live code path: shown only with "Show all fields". */
  legacy?: boolean
  /** Not a stored column (shown for reference only). */
  virtual?: boolean
  proposed: Partial<Record<TicketSystemCombo, FieldVisibility>>
}

const JIRA_BOTH = { 'JIRA/SERVER': 'required', 'JIRA/CLOUD': 'required' } as const
const ALL_REQUIRED = { ...JIRA_BOTH, OTRS: 'required', FRESHDESK: 'required' } as const

/** The dialog's fields, in display order. */
export const TICKET_SYSTEM_FIELDS: readonly TicketSystemField[] = [
  { key: 'name', group: 'general', control: 'text', max: 31, proposed: ALL_REQUIRED },
  { key: 'type', group: 'general', control: 'select', proposed: ALL_REQUIRED },
  { key: 'deploymentType', group: 'general', control: 'select', proposed: JIRA_BOTH },
  { key: 'url', group: 'general', control: 'text', max: 255, proposed: { ...JIRA_BOTH, OTRS: 'optional', FRESHDESK: 'optional' } },
  { key: 'ticketUrl', group: 'general', control: 'text', max: 255, proposed: { 'JIRA/SERVER': 'optional', 'JIRA/CLOUD': 'optional', OTRS: 'optional', FRESHDESK: 'optional' } },
  { key: 'bookTime', group: 'general', control: 'checkbox', proposed: { 'JIRA/SERVER': 'optional', 'JIRA/CLOUD': 'optional' } },
  { key: 'oauthConsumerKey', group: 'auth-server', control: 'text', secret: true, max: 100, proposed: { 'JIRA/SERVER': 'required' } },
  { key: 'oauthConsumerSecret', group: 'auth-server', control: 'textarea', secret: true, max: 4000, proposed: { 'JIRA/SERVER': 'required' } },
  { key: 'callbackUrl', group: 'auth-cloud', control: 'readonly', virtual: true, proposed: { 'JIRA/CLOUD': 'readonly' } },
  { key: 'oauth2ClientId', group: 'auth-cloud', control: 'text', max: 255, proposed: { 'JIRA/CLOUD': 'required' } },
  { key: 'oauth2ClientSecret', group: 'auth-cloud', control: 'password', secret: true, max: 255, proposed: { 'JIRA/CLOUD': 'required' } },
  { key: 'cloudId', group: 'auth-cloud', control: 'readonly', editOnly: true, proposed: { 'JIRA/CLOUD': 'readonly' } },
  { key: 'sync_default_activity', group: 'sync', control: 'select', proposed: { 'JIRA/SERVER': 'optional', 'JIRA/CLOUD': 'optional' } },
  { key: 'login', group: 'legacy', control: 'text', max: 63, legacy: true, proposed: {} },
  { key: 'password', group: 'legacy', control: 'password', secret: true, max: 63, legacy: true, proposed: {} },
  { key: 'publicKey', group: 'legacy', control: 'textarea', secret: true, legacy: true, proposed: {} },
  { key: 'privateKey', group: 'legacy', control: 'textarea', secret: true, legacy: true, proposed: {} },
]

/** Secret fields of the dialog, i.e. the names the backend accepts in `clearSecrets`. */
export const TICKET_SYSTEM_SECRETS: readonly string[] = TICKET_SYSTEM_FIELDS.filter((field) => field.secret === true).map((field) => field.key)

/** Form keys that only carry context for the dialog and never go to the backend. */
export const TICKET_SYSTEM_CONTEXT_KEYS = ['storedType', 'storedDeploymentType', 'cloudId', 'clearSecrets'] as const

export function fieldByKey(key: string): TicketSystemField | undefined {
  return TICKET_SYSTEM_FIELDS.find((field) => field.key === key)
}

/** The type/deployment combination the values describe. An unknown or empty
 *  type falls back to Jira, as the dialog's type select has no empty option. */
export function comboOf(values: FormValues): TicketSystemCombo {
  const type = str(values.type)
  if (type === 'OTRS' || type === 'FRESHDESK') {
    return type
  }

  return str(values.deploymentType) === 'CLOUD' ? 'JIRA/CLOUD' : 'JIRA/SERVER'
}

/** Context of the record being edited: its stored type and deployment type
 *  decide which secrets already exist (the list never ships them). */
export interface TicketSystemContext {
  editing: boolean
  storedType: string
  storedDeploymentType: string
}

export function contextOf(values: FormValues): TicketSystemContext {
  const editing = Number(values.id ?? 0) > 0

  return {
    editing,
    // A stored record without a known type opens as Jira (comboOf) and the
    // backend's Jira factory treats it as Jira Server, so its Server secrets
    // count as stored: blank keeps them instead of forcing a re-entry.
    storedType: str(values.storedType) || (editing ? 'JIRA' : ''),
    storedDeploymentType: str(values.storedDeploymentType),
  }
}

/** What the combination needs (the matrix), independent of "Show all fields". */
export function visibilityOf(field: TicketSystemField, combo: TicketSystemCombo, context: TicketSystemContext): FieldVisibility {
  if (field.legacy === true) {
    return 'hidden'
  }

  if (field.editOnly === true && !context.editing) {
    return 'hidden'
  }

  return field.proposed[combo] ?? 'hidden'
}

/**
 * Whether the field's value differs from the one the dialog opened with. The
 * save sends every field, so a changed value is something the save acts on.
 * Read-only fields hold nothing to send, and the time-booking flag is sent as
 * false for OTRS and Freshdesk whatever the checkbox says.
 */
export function isChanged(field: TicketSystemField, values: FormValues, initial: FormValues): boolean {
  if (field.control === 'readonly') {
    return false
  }

  if (field.key === 'bookTime' && str(values.type) !== 'JIRA') {
    return false
  }

  return str(values[field.key]) !== str(initial[field.key])
}

/** Whether the save would act on the field: a changed value, a pending clear
 *  of its stored value, or a validation error. */
export function carriesSomething(field: TicketSystemField, values: FormValues, initial: FormValues, errors: Record<string, string>): boolean {
  const clearing = Array.isArray(values.clearSecrets) && values.clearSecrets.map(String).includes(field.key)

  return isChanged(field, values, initial) || clearing || errors[field.key] !== undefined
}

/**
 * Whether the field is rendered. One rule: the combination uses it, "Show all
 * fields" is on, or it carries something the save would act on
 * (carriesSomething) — so what is saved is always on screen.
 */
export function isShown(field: TicketSystemField, combo: TicketSystemCombo, context: TicketSystemContext, showAll: boolean, carries = false): boolean {
  // An edit-only field (the resolved cloud ID) has nothing to show for a new record.
  if (field.editOnly === true && !context.editing) {
    return false
  }

  return showAll || carries || visibilityOf(field, combo, context) !== 'hidden'
}

/** The stored record's deployment type when it is a Jira system ('' otherwise or when new). */
export function storedDeployment(context: TicketSystemContext): '' | 'SERVER' | 'CLOUD' {
  if (!context.editing || context.storedType !== 'JIRA') {
    return ''
  }

  return context.storedDeploymentType === 'CLOUD' ? 'CLOUD' : 'SERVER'
}

/** Whether a secret of this field is (assumed to be) stored already: the
 *  secrets of the stored deployment type. The list strips secrets, so this is
 *  the best the dialog can know; a blank field then keeps the stored value. */
export function hasStoredSecret(field: TicketSystemField, context: TicketSystemContext): boolean {
  const stored = storedDeployment(context)

  return (field.group === 'auth-server' && stored === 'SERVER') || (field.group === 'auth-cloud' && stored === 'CLOUD')
}

export function isRequiredNow(field: TicketSystemField, combo: TicketSystemCombo, context: TicketSystemContext): boolean {
  return visibilityOf(field, combo, context) === 'required' && !(field.secret === true && hasStoredSecret(field, context))
}

const URL_PATTERN = /^https?:\/\/[^\s/]+/
const PKCS1_HEADER = '-----BEGIN RSA PRIVATE KEY-----'
const PKCS8_HEADER = '-----BEGIN PRIVATE KEY-----'

/** What a validation rule needs to know about the form being checked. */
interface ValidationScope {
  combo: TicketSystemCombo
  context: TicketSystemContext
  text: (key: string) => string
  /** The value as typed (not trimmed). */
  raw: (key: string) => string
  /** Unchanged since the dialog opened, in the stored combination: not re-checked. */
  grandfathered: (key: string) => boolean
  /** Changed since the dialog opened (isChanged): such a field is shown, so it is checked. */
  changed: (field: TicketSystemField) => boolean
}

function urlError(scope: ValidationScope): string | undefined {
  const url = scope.text('url')
  if (scope.grandfathered('url')) {
    return undefined
  }

  if (scope.combo === 'OTRS' || scope.combo === 'FRESHDESK') {
    return url !== '' && !URL_PATTERN.test(url) ? m.admin_ts_err_url_optional() : undefined
  }

  if (url === '') {
    return scope.combo === 'JIRA/CLOUD' ? m.admin_ts_err_url_cloud() : m.admin_ts_err_url_server()
  }

  return URL_PATTERN.test(url) ? undefined : m.admin_ts_err_url_format()
}

function ticketUrlError(scope: ValidationScope): string | undefined {
  const ticketUrl = scope.text('ticketUrl')
  if (ticketUrl === '' || scope.grandfathered('ticketUrl')) {
    return undefined
  }

  return ticketUrl.split('%s').length - 1 === 1 ? undefined : m.admin_ts_err_ticket_url()
}

function pemError(value: string): string | undefined {
  if (value.startsWith(PKCS1_HEADER)) {
    return m.admin_ts_err_pem_pkcs1()
  }

  // JiraOAuthApiService also accepts a key file path. Only an absolute one is
  // offered here: a relative path would resolve against PHP-FPM's working
  // directory.
  return value.startsWith(PKCS8_HEADER) || value.startsWith('/') ? undefined : m.admin_ts_err_pem_format()
}

/** Checked by their own rules before the per-field loop. */
const GENERAL_CHECKED = new Set(['name', 'type', 'url', 'ticketUrl'])

/** Checks one field beyond the general ones (name, type, URL, ticket URL). */
function fieldError(field: TicketSystemField, scope: ValidationScope): string | undefined {
  const value = scope.text(field.key)
  // The limit applies to what is sent: trimmed fields go out trimmed, the
  // others (the client secret, the legacy password) as typed.
  const sentLength = TRIMMED.has(field.key) ? value.length : scope.raw(field.key).length
  if (field.max !== undefined && sentLength > field.max) {
    return m.admin_ts_err_max({ max: String(field.max) })
  }

  // A field the combination does not use is checked only when it was changed:
  // then it is shown (isShown) and its value is sent.
  if ((visibilityOf(field, scope.combo, scope.context) === 'hidden' && !scope.changed(field)) || GENERAL_CHECKED.has(field.key)) {
    return undefined
  }

  if (value === '') {
    const required = isRequiredNow(field, scope.combo, scope.context) && !(field.secret !== true && scope.grandfathered(field.key))
    if (!required) {
      return undefined
    }

    return field.key === 'oauthConsumerSecret' ? m.admin_ts_err_pem_required() : m.admin_ts_err_required({ label: ticketSystemFieldLabel(field.key) })
  }

  return field.key === 'oauthConsumerSecret' ? pemError(value) : undefined
}


/**
 * Client-side checks before save; field key → message. Column limits apply to
 * every field; the other checks apply to the fields the combination uses and
 * to every changed field, which the dialog shows whatever the type (isShown).
 * A field the combination does not use is never required. When editing, a non-secret
 * value that is unchanged from the stored record and still belongs to the
 * stored combination is not checked either, so an existing record that
 * predates these rules stays saveable.
 */
export function validateTicketSystem(values: FormValues, initial: FormValues): Record<string, string> {
  const context = contextOf(values)
  const combo = comboOf(values)
  const storedCombo = context.editing ? comboOf({ type: context.storedType, deploymentType: context.storedDeploymentType }) : null
  const scope: ValidationScope = {
    combo,
    context,
    text: (key) => str(values[key]).trim(),
    raw: (key) => str(values[key]),
    grandfathered: (key) => context.editing && combo === storedCombo && str(values[key]) === str(initial[key]),
    changed: (field) => isChanged(field, values, initial),
  }

  const errors: Record<string, string | undefined> = {
    name: scope.text('name').length < 3 ? m.admin_ts_err_name() : undefined,
    url: urlError(scope),
    ticketUrl: ticketUrlError(scope),
  }
  for (const field of TICKET_SYSTEM_FIELDS) {
    if (errors[field.key] === undefined && field.control !== 'readonly') {
      errors[field.key] = fieldError(field, scope)
    }
  }

  return Object.fromEntries(Object.entries(errors).filter((entry): entry is [string, string] => entry[1] !== undefined))
}

const LABELS: Record<string, () => string> = {
  name: () => m.admin_f_name(),
  type: () => m.admin_f_type(),
  deploymentType: () => m.admin_f_deployment_type(),
  url: () => m.admin_f_url(),
  ticketUrl: () => m.admin_f_ticket_url(),
  bookTime: () => m.admin_f_book_time(),
  oauthConsumerKey: () => m.admin_f_oauth_key(),
  // The column is called oauth_consumer_secret, but the Server stack reads the
  // RSA private key from it; only the label changes (#1025).
  oauthConsumerSecret: () => m.admin_f_ts_private_key_pem(),
  callbackUrl: () => m.admin_f_ts_callback_url(),
  oauth2ClientId: () => m.admin_f_oauth2_client_id(),
  oauth2ClientSecret: () => m.admin_f_oauth2_client_secret(),
  cloudId: () => m.admin_f_ts_cloud_id(),
  sync_default_activity: () => m.worklogsync_ticket_system_sync_activity(),
  login: () => m.admin_f_login(),
  password: () => m.admin_f_password(),
  publicKey: () => m.admin_f_public_key(),
  privateKey: () => m.admin_f_ts_legacy_private_key(),
}

export function ticketSystemFieldLabel(key: string): string {
  return LABELS[key]?.() ?? key
}

const HINTS: Record<string, (combo: TicketSystemCombo) => string> = {
  name: () => m.admin_ts_hint_name(),
  type: () => m.admin_ts_hint_type(),
  deploymentType: () => m.admin_ts_hint_deployment(),
  url: (combo) => {
    if (combo === 'JIRA/SERVER') {
      return m.admin_ts_hint_url_server()
    }

    return combo === 'JIRA/CLOUD' ? m.admin_ts_hint_url_cloud() : m.admin_ts_hint_url_other()
  },
  ticketUrl: (combo) => ({
    'JIRA/SERVER': m.admin_ts_hint_ticket_url_server(),
    'JIRA/CLOUD': m.admin_ts_hint_ticket_url_cloud(),
    OTRS: m.admin_ts_hint_ticket_url_otrs(),
    FRESHDESK: m.admin_ts_hint_ticket_url_freshdesk(),
  })[combo],
  bookTime: () => m.admin_ts_hint_book_time(),
  oauthConsumerKey: () => m.admin_ts_hint_consumer_key(),
  oauthConsumerSecret: () => m.admin_ts_hint_pem(),
  callbackUrl: () => m.admin_ts_hint_callback(),
  oauth2ClientId: () => m.admin_ts_hint_client_id(),
  oauth2ClientSecret: () => m.admin_ts_hint_client_secret(),
  cloudId: () => m.admin_ts_hint_cloud_id(),
  sync_default_activity: () => m.admin_ts_hint_sync_activity(),
  login: () => m.admin_ts_hint_login(),
  password: () => m.admin_ts_hint_legacy_secret(),
  publicKey: () => m.admin_ts_hint_public_key(),
  privateKey: () => m.admin_ts_hint_legacy_private_key(),
}

/** The field's help text for this combination; for a secret in edit mode it
 *  also says whether blank keeps a stored value or a value is needed now. */
export function ticketSystemFieldHint(field: TicketSystemField, combo: TicketSystemCombo, context: TicketSystemContext): string {
  const hint = HINTS[field.key]?.(combo) ?? ''
  if (field.secret !== true || !context.editing || visibilityOf(field, combo, context) === 'hidden') {
    return hint
  }

  return `${hint} ${hasStoredSecret(field, context) ? m.admin_ts_hint_keep() : m.admin_ts_hint_enter_now()}`
}

/** The combination's display name ("Jira Cloud", "OTRS", …). */
export function comboLabel(combo: TicketSystemCombo): string {
  return { 'JIRA/SERVER': m.admin_ts_combo_server(), 'JIRA/CLOUD': m.admin_ts_combo_cloud(), OTRS: 'OTRS', FRESHDESK: 'Freshdesk' }[combo]
}

/** Trimmed on save: identifiers, URLs and the key material. */
const TRIMMED = new Set(['name', 'url', 'ticketUrl', 'oauthConsumerKey', 'oauthConsumerSecret', 'oauth2ClientId'])

/**
 * The save payload. Every field is sent, so switching the type and back loses
 * nothing: a field the combination does not use either still holds its loaded
 * value or is shown with "Discard" (isShown); secrets sent blank are kept by
 * the backend.
 * `clearSecrets` lists the stored secrets to remove (edit only). bookTime is
 * sent as false for OTRS/Freshdesk, whose integration does not exist.
 */
export function ticketSystemPayload(values: FormValues): Record<string, unknown> {
  const { sync_default_activity: syncActivity, clearSecrets, ...rest } = values
  const payload: Record<string, unknown> = { ...rest }
  for (const key of TICKET_SYSTEM_CONTEXT_KEYS) {
    delete payload[key]
  }
  for (const key of TRIMMED) {
    if (typeof payload[key] === 'string') {
      payload[key] = payload[key].trim()
    }
  }

  if (str(values.type) !== 'JIRA') {
    payload.bookTime = false
  }

  const activity = Number(syncActivity ?? 0)
  payload.syncDefaultActivityId = activity > 0 ? activity : null

  const clear = Array.isArray(clearSecrets) ? clearSecrets.map(String).filter((key) => TICKET_SYSTEM_SECRETS.includes(key)) : []
  if (Number(values.id ?? 0) > 0 && clear.length > 0) {
    payload.clearSecrets = clear
  }

  return payload
}
