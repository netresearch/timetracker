/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { TicketSystemFormBody } from '../components/TicketSystemForm'
import { num, str } from '../lib/coerce'
import { formatUserDate } from '../lib/dateFormat'
import { m } from '../paraglide/messages.js'
import { ticketSystemPayload, validateTicketSystem } from './ticketSystemForm'
import type { EntityDescriptor, OptionLookup, OptionSource } from './types'

type Row = Record<string, unknown>

function mark(value: unknown): string {
  return value ? '✓' : '—'
}

/** id→name via a shared option source, for relation grid columns. */
function rel(source: OptionSource) {
  return (row: Row, key: string, options: OptionLookup): string => {
    const id = Number(row[key] ?? 0)

    return id > 0 ? (options(source).find((o) => o.id === id)?.label ?? String(id)) : ''
  }
}

/** Read the first present key (handles Base::toArray camel+snake duplication). */
function pick(row: Row, ...keys: string[]): unknown {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null) {
      return row[key]
    }
  }

  return undefined
}

/** Like rel(), but resolves the id via pick() so both snake_case and camelCase
 *  payload keys (Base::toArray emits both) work for relation grid columns. */
function relPick(source: OptionSource, ...keys: string[]) {
  return (row: Row, options: OptionLookup): string => {
    const id = Number(pick(row, ...keys) ?? 0)

    return id > 0 ? (options(source).find((option) => option.id === id)?.label ?? String(id)) : ''
  }
}

const bool: (v: unknown) => boolean = Boolean

/** Language endonyms for the user `locale` column (mirrors the form's options). */
const LOCALE_NAMES: Record<string, string> = { de: 'Deutsch', en: 'English', es: 'Español', fr: 'Français', ru: 'Русский' }
function localeLabel(value: unknown): string {
  const code = str(value)

  return LOCALE_NAMES[code] ?? code
}

/** Per-day working hours in week order (Mon→Sun), compact, for the contract list.
 *  Contract keys are JS getDay()-indexed, so hours_0 is Sunday. */
function hoursSummary(row: Row): string {
  return [1, 2, 3, 4, 5, 6, 0].map((day) => String(Number(row[`hours_${day}`] ?? 0))).join(' / ')
}

/** Billing method (0/1/2) → its label, for the project list. */
function billingLabel(value: unknown): string {
  return [m.admin_billing_none(), m.admin_billing_tm(), m.admin_billing_fp()][Number(value ?? 0)] ?? ''
}

export function adminEntities(): EntityDescriptor[] {
  return [
    {
      key: 'customers',
      title: () => m.admin_e_customers(),
      description: () => m.admin_desc_customers(),
      listEndpoint: '/getAllCustomers',
      rowKey: 'customer',
      saveEndpoint: '/customer/save',
      deleteEndpoint: '/customer/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'teams', size: 'list', priority: 2, label: () => m.admin_f_teams(), render: (row, o) => ((row.teams as number[]) ?? []).map((id) => o('teams').find((t) => t.id === id)?.label ?? id).join(', ') },
        { key: 'active', size: 'flag', priority: 1, label: () => m.admin_f_active(), render: (row) => mark(row.active), align: 'center', boolean: true },
        { key: 'global', size: 'flag', priority: 3, label: () => m.admin_f_global(), render: (row) => mark(row.global), align: 'center', boolean: true },
        { key: 'last_activity', size: 'date', priority: 2, label: () => m.admin_f_last_activity() },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
        { name: 'active', label: () => m.admin_f_active(), type: 'checkbox' },
        { name: 'global', label: () => m.admin_f_global(), type: 'checkbox', help: () => m.admin_help_global() },
        { name: 'teams', label: () => m.admin_f_teams(), type: 'multiselect', source: 'teams' },
      ],
      rowLabel: (row) => str(row.name),
      toForm: (row) => row === null
        ? { id: 0, name: '', active: true, global: false, teams: [] }
        : { id: num(row.id), name: str(row.name), active: bool(row.active), global: bool(row.global), teams: (row.teams as number[]) ?? [] },
      toPayload: (v) => ({ id: v.id, name: v.name, active: v.active, global: v.global, teams: v.teams }),
    },
    {
      key: 'projects',
      title: () => m.admin_e_projects(),
      description: () => m.admin_desc_projects(),
      listEndpoint: '/getAllProjects',
      rowKey: 'project',
      saveEndpoint: '/project/save',
      deleteEndpoint: '/project/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'customer', size: 'rel-wide', priority: 1, label: () => m.admin_f_customer(), render: (row, o) => rel('customers')(row, 'customer', o) },
        { key: 'jiraId', size: 'code', priority: 1, label: () => m.admin_f_jira_id() },
        { key: 'active', size: 'flag', priority: 1, label: () => m.admin_f_active(), render: (row) => mark(row.active), align: 'center', boolean: true },
        { key: 'global', size: 'flag', priority: 5, label: () => m.admin_f_global(), render: (row) => mark(row.global), align: 'center', boolean: true },
        { key: 'project_lead', size: 'user', priority: 3, label: () => m.admin_f_project_lead(), render: (row, o) => relPick('users', 'project_lead', 'projectLead')(row, o) },
        { key: 'technical_lead', size: 'user', priority: 6, label: () => m.admin_f_technical_lead(), render: (row, o) => relPick('users', 'technical_lead', 'technicalLead')(row, o) },
        { key: 'ticket_system', size: 'rel', priority: 4, label: () => m.admin_f_ticket_system(), render: (row, o) => relPick('ticketSystems', 'ticket_system', 'ticketSystem')(row, o) },
        { key: 'billing', size: 'enum', priority: 7, label: () => m.admin_f_billing(), render: (row) => billingLabel(row.billing) },
        // View-only: auto-synced from the ticket system (no matching field → read-only).
        { key: 'subtickets', size: 'list', priority: 8, label: () => m.admin_f_subtickets() },
        // When the subtickets were last synced (— = never). The sync button refreshes it.
        { key: 'subticketsSyncedAt', size: 'date', priority: 9, label: () => m.admin_f_subtickets_synced(), render: (row) => { const v = str(row.subticketsSyncedAt); return v === '' ? '—' : formatUserDate(v.split('T')[0] ?? v) } },
        { key: 'last_activity', size: 'date', priority: 5, label: () => m.admin_f_last_activity() },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
        { name: 'customer', label: () => m.admin_f_customer(), type: 'select', source: 'customers', lockedOnEdit: true },
        { name: 'ticket_system', label: () => m.admin_f_ticket_system(), type: 'select', source: 'ticketSystems' },
        { name: 'jiraId', label: () => m.admin_f_jira_id(), type: 'text' },
        { name: 'jiraTicket', label: () => m.admin_f_jira_ticket(), type: 'text' },
        { name: 'additionalInformationFromExternal', label: () => m.admin_f_ext_info(), type: 'checkbox' },
        { name: 'active', label: () => m.admin_f_active(), type: 'checkbox' },
        { name: 'global', label: () => m.admin_f_global(), type: 'checkbox', help: () => m.admin_help_global() },
        { name: 'project_lead', label: () => m.admin_f_project_lead(), type: 'select', source: 'users', activeOnly: true },
        { name: 'technical_lead', label: () => m.admin_f_technical_lead(), type: 'select', source: 'users', activeOnly: true },
        { name: 'offer', label: () => m.admin_f_offer(), type: 'text' },
        { name: 'cost_center', label: () => m.admin_f_cost_center(), type: 'text' },
        {
          name: 'billing', label: () => m.admin_f_billing(), type: 'select', help: () => m.admin_help_billing(),
          staticOptions: [
            { value: 0, label: () => m.admin_billing_none() },
            { value: 1, label: () => m.admin_billing_tm() },
            { value: 2, label: () => m.admin_billing_fp() },
          ],
        },
        { name: 'estimation', label: () => m.admin_f_estimation(), type: 'text' },
        { name: 'internalJiraProjectKey', label: () => m.admin_f_internal_jira_key(), type: 'text' },
        { name: 'internalJiraTicketSystem', label: () => m.admin_f_internal_jira_system(), type: 'select', source: 'ticketSystems', stringValue: true },
        { name: 'invoice', label: () => m.admin_f_invoice(), type: 'text' },
        { name: 'internalReference', label: () => m.admin_f_internal_ref(), type: 'text' },
        { name: 'externalReference', label: () => m.admin_f_external_ref(), type: 'text' },
      ],
      // Jira subticket sync (parity with the legacy admin): a per-row pull and a
      // global "sync all". The subtickets column above is read-only; these refresh it.
      syncSubticketsEndpoint: (row) => `/projects/${num(row.id)}/syncsubtickets`,
      syncAllSubticketsEndpoint: '/projects/syncsubtickets',
      rowLabel: (row) => str(row.name),
      toForm: (row) => row === null
        ? { id: 0, name: '', customer: 0, ticket_system: 0, jiraId: '', jiraTicket: '', additionalInformationFromExternal: false, active: true, global: false, project_lead: 0, technical_lead: 0, offer: '', cost_center: '', billing: 0, estimation: '', internalJiraProjectKey: '', internalJiraTicketSystem: '', invoice: '', internalReference: '', externalReference: '' }
        : {
            id: num(row.id),
            name: str(row.name),
            customer: num(pick(row, 'customer')),
            ticket_system: num(pick(row, 'ticket_system', 'ticketSystem')),
            jiraId: str(pick(row, 'jiraId', 'jira_id')),
            jiraTicket: str(pick(row, 'jiraTicket', 'jira_ticket')),
            additionalInformationFromExternal: bool(pick(row, 'additionalInformationFromExternal', 'additional_information_from_external')),
            active: bool(row.active),
            global: bool(row.global),
            project_lead: num(pick(row, 'project_lead', 'projectLead')),
            technical_lead: num(pick(row, 'technical_lead', 'technicalLead')),
            offer: str(row.offer),
            cost_center: str(pick(row, 'cost_center', 'costCenter')),
            billing: num(row.billing),
            estimation: str(pick(row, 'estimationText', 'estimation')),
            internalJiraProjectKey: str(pick(row, 'internalJiraProjectKey', 'internal_jira_project_key')),
            internalJiraTicketSystem: str(pick(row, 'internalJiraTicketSystem', 'internal_jira_ticket_system')),
            invoice: str(row.invoice),
            internalReference: str(pick(row, 'internalReference', 'internal_reference')),
            externalReference: str(pick(row, 'externalReference', 'external_reference')),
          },
      toPayload: (v) => ({ ...v }),
    },
    {
      key: 'users',
      title: () => m.admin_e_users(),
      description: () => m.admin_desc_users(),
      listEndpoint: '/getAllUsers',
      rowKey: 'user',
      saveEndpoint: '/user/save',
      deleteEndpoint: '/user/delete',
      columns: [
        { key: 'username', size: 'text', priority: 1, label: () => m.admin_f_username() },
        { key: 'abbr', size: 'code', priority: 1, label: () => m.admin_f_abbr(), warn: (row) => Boolean(row.abbr_duplicate) },
        { key: 'type', size: 'enum', priority: 3, label: () => m.admin_f_type() },
        { key: 'locale', size: 'enum', priority: 5, label: () => m.admin_f_language(), render: (row) => localeLabel(row.locale) },
        { key: 'teams', size: 'list', priority: 4, label: () => m.admin_f_teams(), render: (row, o) => ((row.teams as number[]) ?? []).map((id) => o('teams').find((t) => t.id === id)?.label ?? id).join(', ') },
        { key: 'active', size: 'flag', priority: 1, label: () => m.admin_f_active(), render: (row) => mark(row.active), align: 'center', boolean: true },
        { key: 'is_local', size: 'flag', priority: 6, label: () => m.admin_f_local_account(), render: (row) => mark(row.is_local), align: 'center', boolean: true },
        { key: 'totp_enabled', size: 'flag', priority: 6, label: () => m.admin_f_2fa(), render: (row) => mark(row.totp_enabled), align: 'center', boolean: true },
        // A count, not a dot — "how many devices" matters for the break-glass reset.
        { key: 'passkeys', size: 'num', priority: 6, label: () => m.admin_f_passkeys(), render: (row) => (num(row.passkeys) > 0 ? String(num(row.passkeys)) : '—'), align: 'center' },
        { key: 'last_activity', size: 'date', priority: 4, label: () => m.admin_f_last_activity() },
      ],
      fields: [
        { name: 'username', label: () => m.admin_f_username(), type: 'text', required: true },
        { name: 'active', label: () => m.admin_f_active(), type: 'checkbox' },
        { name: 'abbr', label: () => m.admin_f_abbr(), type: 'text', required: true },
        {
          name: 'locale', label: () => m.admin_f_language(), type: 'select', stringValue: true,
          staticOptions: [
            { value: 'de', label: () => 'Deutsch' }, { value: 'en', label: () => 'English' },
            { value: 'es', label: () => 'Español' }, { value: 'fr', label: () => 'Français' },
            { value: 'ru', label: () => 'Русский' },
          ],
        },
        {
          name: 'type', label: () => m.admin_f_type(), type: 'select', stringValue: true, help: () => m.admin_help_user_type(),
          staticOptions: [
            { value: 'USER', label: () => m.admin_type_user() },
            { value: 'DEV', label: () => m.admin_type_dev() },
            { value: 'PL', label: () => m.admin_type_pl() },
            { value: 'ADMIN', label: () => m.admin_type_admin() },
          ],
        },
        {
          name: 'authSource', label: () => m.admin_f_auth_source(), type: 'select', stringValue: true, help: () => m.admin_help_auth_source(),
          staticOptions: [
            { value: 'local', label: () => m.admin_auth_source_local() },
            { value: 'ldap', label: () => m.admin_auth_source_ldap() },
          ],
        },
        { name: 'password', label: () => m.admin_f_password(), type: 'password', help: () => m.admin_help_password() },
        { name: 'teams', label: () => m.admin_f_teams(), type: 'multiselect', source: 'teams', required: true },
      ],
      resetTwoFactorEndpoint: '/user/reset-2fa',
      rowLabel: (row) => str(row.username),
      toForm: (row) => row === null
        ? { id: 0, username: '', abbr: '', locale: 'de', type: 'DEV', active: true, password: '', authSource: 'ldap', teams: [] }
        : { id: num(row.id), username: str(row.username), abbr: str(row.abbr), locale: str(row.locale) || 'de', type: str(row.type) || 'DEV', active: bool(row.active), password: '', authSource: bool(row.is_local) ? 'local' : 'ldap', teams: (row.teams as number[]) ?? [] },
      // locale/type/authSource are string selects; the shell stores select values as
      // numbers, so re-stringify here before sending. password is write-only (never
      // echoed back from the server) — it starts blank and only travels on submit.
      toPayload: (v) => ({ id: v.id, username: v.username, abbr: v.abbr, locale: v.locale, type: v.type, active: v.active, password: v.password, authSource: v.authSource, teams: v.teams }),
    },
    {
      key: 'teams',
      title: () => m.admin_e_teams(),
      description: () => m.admin_desc_teams(),
      listEndpoint: '/getAllTeams',
      rowKey: 'team',
      saveEndpoint: '/team/save',
      deleteEndpoint: '/team/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'lead_user_id', size: 'user', priority: 2, label: () => m.admin_f_team_lead(), render: (row, o) => rel('users')(row, 'lead_user_id', o) },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
        { name: 'lead_user_id', label: () => m.admin_f_team_lead(), type: 'select', source: 'users', required: true },
      ],
      rowLabel: (row) => str(row.name),
      toForm: (row) => row === null
        ? { id: 0, name: '', lead_user_id: 0 }
        : { id: num(row.id), name: str(row.name), lead_user_id: num(row.lead_user_id) },
      toPayload: (v) => ({ id: v.id, name: v.name, lead_user_id: v.lead_user_id }),
    },
    {
      key: 'holidays',
      title: () => m.admin_e_holidays(),
      description: () => m.admin_desc_holidays(),
      listEndpoint: '/getAllHolidays',
      rowKey: 'holiday',
      saveEndpoint: '/holiday/save',
      deleteEndpoint: '/holiday/delete',
      // Holidays are immutable and keyed by day → add + delete only, no editing.
      // The backend exposes a synthetic numeric id (Ymd) for row tracking; delete keys on day.
      editable: false,
      deletePayload: (row) => ({ day: str(row.day) }),
      importAction: {
        endpoint: '/holiday/import-ical',
        fileAccept: '.ics,text/calendar',
        label: () => m.admin_holiday_import(),
        hint: () => m.admin_holiday_import_hint(),
        urlLabel: () => m.admin_holiday_import_url(),
        fileLabel: () => m.admin_holiday_import_file(),
        busyLabel: () => m.admin_holiday_import_busy(),
        needsInput: () => m.admin_holiday_import_needs_input(),
        done: (counts) => m.admin_holiday_import_done(counts),
        error: () => m.admin_holiday_import_error(),
      },
      columns: [
        { key: 'day', size: 'date', priority: 1, label: () => m.admin_f_day() },
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
      ],
      fields: [
        { name: 'day', label: () => m.admin_f_day(), type: 'date', required: true },
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
      ],
      rowLabel: (row) => `${str(row.day)} ${str(row.name)}`,
      toForm: (row) => row === null ? { id: 0, day: '', name: '' } : { id: num(row.id), day: str(row.day), name: str(row.name) },
      toPayload: (v) => ({ day: v.day, name: v.name }),
    },
    {
      key: 'presets',
      title: () => m.admin_e_presets(),
      description: () => m.admin_desc_presets(),
      listEndpoint: '/getAllPresets',
      rowKey: 'preset',
      saveEndpoint: '/preset/save',
      deleteEndpoint: '/preset/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'customer', size: 'rel-wide', priority: 2, label: () => m.admin_f_customer(), render: (row, o) => rel('customers')(row, 'customer', o) },
        { key: 'project', size: 'rel', priority: 2, label: () => m.admin_f_project(), render: (row, o) => rel('projects')(row, 'project', o) },
        { key: 'activity', size: 'rel', priority: 3, label: () => m.admin_f_activity(), render: (row, o) => rel('activities')(row, 'activity', o) },
        { key: 'description', size: 'text', priority: 4, label: () => m.admin_f_description() },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
        { name: 'customer', label: () => m.admin_f_customer(), type: 'select', source: 'customers', required: true },
        { name: 'project', label: () => m.admin_f_project(), type: 'select', source: 'projects', required: true },
        { name: 'activity', label: () => m.admin_f_activity(), type: 'select', source: 'activities', required: true },
        { name: 'description', label: () => m.admin_f_description(), type: 'text' },
      ],
      rowLabel: (row) => str(row.name),
      toForm: (row) => row === null
        ? { id: 0, name: '', customer: 0, project: 0, activity: 0, description: '' }
        : { id: num(row.id), name: str(row.name), customer: num(row.customer), project: num(row.project), activity: num(row.activity), description: str(row.description) },
      toPayload: (v) => ({ ...v }),
    },
    {
      key: 'ticketsystems',
      title: () => m.admin_e_ticketsystems(),
      description: () => m.admin_desc_ticketsystems(),
      listEndpoint: '/getTicketSystems',
      rowKey: 'ticketSystem',
      saveEndpoint: '/ticketsystem/save',
      deleteEndpoint: '/ticketsystem/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'type', size: 'enum', priority: 2, label: () => m.admin_f_type() },
        { key: 'bookTime', size: 'flag', priority: 2, label: () => m.admin_f_book_time(), render: (row) => mark(pick(row, 'bookTime', 'book_time')), align: 'center', boolean: true },
        { key: 'url', size: 'text', priority: 3, label: () => m.admin_f_url() },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
        {
          name: 'type', label: () => m.admin_f_type(), type: 'select', stringValue: true,
          staticOptions: [
            { value: 'JIRA', label: () => 'JIRA' }, { value: 'OTRS', label: () => 'OTRS' }, { value: 'FRESHDESK', label: () => 'FRESHDESK' },
          ],
        },
        { name: 'bookTime', label: () => m.admin_f_book_time(), type: 'checkbox', help: () => m.admin_help_book_time() },
        { name: 'url', label: () => m.admin_f_url(), type: 'text' },
        { name: 'ticketUrl', label: () => m.admin_f_ticket_url(), type: 'text' },
        { name: 'login', label: () => m.admin_f_login(), type: 'text' },
        { name: 'password', label: () => m.admin_f_password(), type: 'password' },
        { name: 'publicKey', label: () => m.admin_f_public_key(), type: 'textarea' },
        { name: 'privateKey', label: () => m.admin_f_private_key(), type: 'textarea' },
        { name: 'oauthConsumerKey', label: () => m.admin_f_oauth_key(), type: 'text' },
        { name: 'oauthConsumerSecret', label: () => m.admin_f_ts_private_key_pem(), type: 'textarea' },
        {
          name: 'deploymentType', label: () => m.admin_f_deployment_type(), type: 'select', stringValue: true,
          staticOptions: [
            { value: 'SERVER', label: () => 'SERVER' }, { value: 'CLOUD', label: () => 'CLOUD' },
          ],
        },
        { name: 'oauth2ClientId', label: () => m.admin_f_oauth2_client_id(), type: 'text' },
        { name: 'oauth2ClientSecret', label: () => m.admin_f_oauth2_client_secret(), type: 'password' },
        // Worklog sync (ADR-023): the fallback activity for imported entries.
        // Nullable ("—" clears it).
        { name: 'sync_default_activity', label: () => m.worklogsync_ticket_system_sync_activity(), type: 'select', source: 'activities' },
      ],
      rowLabel: (row) => str(row.name),
      // Credentials are not returned by the list (server-side filtered), so the
      // form opens them blank; the backend keeps the stored value when a field
      // is submitted blank (see SaveTicketSystemAction preserve-on-blank).
      toForm: (row) => row === null
        ? {
            id: 0, name: '', type: 'JIRA', bookTime: false, url: '', ticketUrl: '', login: '', password: '', publicKey: '', privateKey: '', oauthConsumerKey: '', oauthConsumerSecret: '', deploymentType: 'SERVER', oauth2ClientId: '', oauth2ClientSecret: '', sync_default_activity: 0,
            storedType: '', storedDeploymentType: '', cloudId: '', clearSecrets: [],
          }
        : {
            id: num(row.id), name: str(row.name), type: str(pick(row, 'type')) || 'JIRA',
            bookTime: bool(pick(row, 'bookTime', 'book_time')),
            url: str(row.url), ticketUrl: str(pick(row, 'ticketUrl', 'ticket_url')),
            login: str(row.login), password: '', publicKey: '', privateKey: '',
            oauthConsumerKey: '', oauthConsumerSecret: '',
            deploymentType: str(pick(row, 'deploymentType', 'deployment_type')) || 'SERVER',
            oauth2ClientId: str(pick(row, 'oauth2ClientId', 'oauth2_client_id')), oauth2ClientSecret: '',
            // Base::toArray emits the relation id under both camel/snake keys.
            sync_default_activity: num(pick(row, 'syncDefaultActivity', 'sync_default_activity')),
            // Dialog context, never sent (ticketSystemPayload drops it): the
            // stored type decides which secrets already exist.
            storedType: str(pick(row, 'type')),
            storedDeploymentType: str(pick(row, 'deploymentType', 'deployment_type')),
            cloudId: str(pick(row, 'cloudId', 'cloud_id')),
            clearSecrets: [],
          },
      // Maps the sync activity to the DTO's syncDefaultActivityId, drops the
      // dialog context keys and sends clearSecrets only when an edit asks for it.
      toPayload: (v) => ticketSystemPayload(v),
      formBody: TicketSystemFormBody,
      validate: validateTicketSystem,
      wideForm: true,
    },
    {
      key: 'personio',
      title: () => m.admin_e_personio(),
      description: () => m.admin_desc_personio(),
      listEndpoint: '/getPersonioConfigs',
      rowKey: 'personio',
      saveEndpoint: '/personio-config/save',
      deleteEndpoint: '/personio-config/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'baseUrl', size: 'text', priority: 3, label: () => m.admin_f_base_url(), render: (row) => str(pick(row, 'baseUrl', 'base_url')) },
        { key: 'clientId', size: 'code', priority: 3, label: () => m.admin_f_client_id(), render: (row) => str(pick(row, 'clientId', 'client_id')) },
        { key: 'absence_project', size: 'rel', priority: 2, label: () => m.admin_f_absence_project(), render: (row, o) => relPick('projects', 'absenceProject', 'absence_project')(row, o) },
        { key: 'active', size: 'flag', priority: 1, label: () => m.admin_f_active(), render: (row) => mark(row.active), align: 'center', boolean: true },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true, help: () => m.admin_help_personio_name() },
        { name: 'baseUrl', label: () => m.admin_f_base_url(), type: 'text', required: true, help: () => m.admin_help_personio_base_url() },
        { name: 'clientId', label: () => m.admin_f_client_id(), type: 'text', required: true, help: () => m.admin_help_personio_client_id() },
        { name: 'clientSecret', label: () => m.admin_f_client_secret(), type: 'text', help: () => m.admin_f_secret_hint() },
        { name: 'absence_project', label: () => m.admin_f_absence_project(), type: 'select', source: 'projects', help: () => m.admin_help_personio_absence_project() },
        { name: 'active', label: () => m.admin_f_active(), type: 'checkbox', help: () => m.admin_help_personio_active() },
      ],
      rowLabel: (row) => str(row.name),
      // The client secret is not returned by the list (server-side filtered), so
      // the form opens it blank; the backend keeps the stored value when it is
      // submitted blank (see SavePersonioConfigAction preserve-on-blank).
      toForm: (row) => row === null
        ? { id: 0, name: '', baseUrl: '', clientId: '', clientSecret: '', absence_project: 0, active: true }
        : {
            id: num(row.id), name: str(row.name),
            baseUrl: str(pick(row, 'baseUrl', 'base_url')),
            clientId: str(pick(row, 'clientId', 'client_id')),
            clientSecret: '',
            // Base::toArray emits the relation id under both camel/snake keys.
            absence_project: num(pick(row, 'absenceProject', 'absence_project')),
            active: bool(row.active),
          },
      // Map the absence-project select onto the DTO's camelCase id and drop the
      // snake_case form key. 0 ("—") clears the relation → null.
      toPayload: (v) => {
        const { absence_project: absenceProject, ...rest } = v

        return {
          ...rest,
          absenceProjectId: num(absenceProject) > 0 ? num(absenceProject) : null,
        }
      },
    },
    {
      key: 'activities',
      title: () => m.admin_e_activities(),
      description: () => m.admin_desc_activities(),
      listEndpoint: '/getActivities',
      rowKey: 'activity',
      saveEndpoint: '/activity/save',
      deleteEndpoint: '/activity/delete',
      columns: [
        { key: 'name', size: 'text', priority: 1, label: () => m.admin_f_name() },
        { key: 'needsTicket', size: 'flag', priority: 2, label: () => m.admin_f_needs_ticket(), render: (row) => mark(pick(row, 'needsTicket', 'needs_ticket')), align: 'center', boolean: true },
        { key: 'factor', size: 'num', priority: 2, label: () => m.admin_f_factor(), align: 'right' },
      ],
      fields: [
        { name: 'name', label: () => m.admin_f_name(), type: 'text', required: true },
        { name: 'needsTicket', label: () => m.admin_f_needs_ticket(), type: 'checkbox', help: () => m.admin_help_needs_ticket() },
        { name: 'factor', label: () => m.admin_f_factor(), type: 'number', help: () => m.admin_help_factor() },
      ],
      rowLabel: (row) => str(row.name),
      toForm: (row) => row === null
        ? { id: 0, name: '', needsTicket: false, factor: 1 }
        : { id: num(row.id), name: str(row.name), needsTicket: bool(pick(row, 'needsTicket', 'needs_ticket')), factor: num(row.factor) },
      toPayload: (v) => ({ ...v }),
    },
    {
      key: 'contracts',
      title: () => m.admin_e_contracts(),
      description: () => m.admin_desc_contracts(),
      listEndpoint: '/getContracts',
      rowKey: 'contract',
      saveEndpoint: '/contract/save',
      deleteEndpoint: '/contract/delete',
      columns: [
        { key: 'user_id', size: 'user', priority: 1, label: () => m.admin_f_username(), render: (row, o) => rel('users')(row, 'user_id', o) },
        { key: 'start', size: 'date', priority: 1, label: () => m.admin_f_start() },
        { key: 'end', size: 'date', priority: 2, label: () => m.admin_f_end() },
        { key: 'hours_summary', size: 'code', priority: 3, label: () => m.admin_f_hours(), render: (row) => hoursSummary(row) },
      ],
      fields: [
        { name: 'user_id', label: () => m.admin_f_username(), type: 'select', source: 'users', required: true },
        { name: 'start', label: () => m.admin_f_start(), type: 'date', required: true },
        { name: 'end', label: () => m.admin_f_end(), type: 'date' },
        { name: 'hours_1', label: () => m.admin_day_1(), type: 'number' },
        { name: 'hours_2', label: () => m.admin_day_2(), type: 'number' },
        { name: 'hours_3', label: () => m.admin_day_3(), type: 'number' },
        { name: 'hours_4', label: () => m.admin_day_4(), type: 'number' },
        { name: 'hours_5', label: () => m.admin_day_5(), type: 'number' },
        { name: 'hours_6', label: () => m.admin_day_6(), type: 'number' },
        { name: 'hours_0', label: () => m.admin_day_0(), type: 'number' },
      ],
      rowLabel: (row) => str(row.start),
      toForm: (row) => row === null
        ? { id: 0, user_id: 0, start: '', end: '', hours_1: 8, hours_2: 8, hours_3: 8, hours_4: 8, hours_5: 8, hours_6: 0, hours_0: 0 }
        : {
            id: num(row.id), user_id: num(row.user_id), start: str(row.start), end: str(row.end),
            hours_1: num(row.hours_1), hours_2: num(row.hours_2), hours_3: num(row.hours_3),
            hours_4: num(row.hours_4), hours_5: num(row.hours_5), hours_6: num(row.hours_6), hours_0: num(row.hours_0),
          },
      toPayload: (v) => ({ ...v }),
    },
  ]
}
