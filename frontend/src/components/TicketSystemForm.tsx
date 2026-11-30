/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createEffect, createSignal, createUniqueId, For, Match, on, Show, Switch, type JSX } from 'solid-js'

import {
  carriesSomething,
  comboLabel,
  comboOf,
  contextOf,
  hasStoredSecret,
  isRequiredNow,
  isShown,
  storedDeployment,
  ticketSystemFieldHint,
  ticketSystemFieldLabel,
  TICKET_SYSTEM_FIELDS,
  visibilityOf,
  type TicketSystemField,
  type TicketSystemGroup,
} from '../admin/ticketSystemForm'
import type { EntityFormBodyProps } from '../admin/types'
import { str } from '../lib/coerce'
import { getShowFormHelp, setShowFormHelp } from '../lib/formHelpPref'
import { m } from '../paraglide/messages.js'

/** Shell commands, PEM headers, link patterns and OAuth scopes in a hint are
 *  set as code; the patterns are language-independent. */
const CODE_PATTERN = /(openssl [^.:]+?(?=\)|\. |$)|-----BEGIN (?:RSA )?PRIVATE KEY-----|https?:\/\/[^\s,;]+%s|read:jira-work|write:jira-work)/

function HintText(props: { text: string }): JSX.Element {
  // split() with a capture group alternates plain text and matches.
  const segments = () => props.text.split(CODE_PATTERN).map((part, index) => ({ part, code: index % 2 === 1 }))

  return (
    <For each={segments()}>
      {(segment) => (segment.code ? <code>{segment.part}</code> : segment.part)}
    </For>
  )
}

const GROUPS: { group: Exclude<TicketSystemGroup, 'general'>; legend: () => string }[] = [
  { group: 'auth-server', legend: () => m.admin_ts_group_server() },
  { group: 'auth-cloud', legend: () => m.admin_ts_group_cloud() },
  { group: 'sync', legend: () => m.admin_ts_group_sync() },
  { group: 'legacy', legend: () => m.admin_ts_group_legacy() },
]

/** The Jira Cloud OAuth 2.0 callback: the absolute `/jiraoauthcallback` route,
 *  without the `?tsid=` the Server flow appends. Derived from the page origin,
 *  like every other API path the SPA calls. */
export function jiraCallbackUrl(): string {
  return `${globalThis.location.origin}/jiraoauthcallback`
}

/**
 * Body of the ticket-system dialog (#1025): shows the fields the chosen type
 * and deployment type need, in label | control | help rows. Help texts are off
 * by default (one persisted switch for all of them, plus an ⓘ per field);
 * "Show all fields" reveals the rest, marked as not used.
 */
export function TicketSystemFormBody(props: EntityFormBodyProps): JSX.Element {
  const prefix = createUniqueId()
  const [showHelp, setShowHelp] = createSignal(getShowFormHelp())
  const [showAll, setShowAll] = createSignal(false)
  const [openHelp, setOpenHelp] = createSignal<Record<string, boolean>>({})
  const [announcement, setAnnouncement] = createSignal('')

  const combo = () => comboOf(props.values)
  const context = () => contextOf(props.values)
  const clearList = (): string[] => (Array.isArray(props.values.clearSecrets) ? props.values.clearSecrets.map(String) : [])
  const carries = (field: TicketSystemField) => carriesSomething(field, props.values, props.initial, props.errors)
  const shown = (field: TicketSystemField) => isShown(field, combo(), context(), showAll(), carries(field))
  // Tell screen-reader users when a type or deployment switch changes the form.
  createEffect(on(combo, (current) => {
    const count = TICKET_SYSTEM_FIELDS.filter(shown).length
    setAnnouncement(m.admin_ts_form_updated({ combo: comboLabel(current), count: String(count) }))
  }, { defer: true }))

  const switchNote = (): string => {
    const stored = storedDeployment(context())
    if (stored === '' || str(props.values.type) !== 'JIRA' || str(props.values.deploymentType || 'SERVER') === stored) {
      return ''
    }

    return m.admin_ts_switch_note({ deployment: stored === 'CLOUD' ? m.admin_ts_deploy_cloud() : m.admin_ts_deploy_server() })
  }

  const toggleHelp = (on: boolean) => {
    setShowHelp(on)
    setShowFormHelp(on)
    setOpenHelp({})
  }

  const set = (key: string, value: string | number | boolean) => {
    props.setField(key, value)
    if (props.errors[key] !== undefined) {
      props.clearError(key)
    }
  }

  const toggleClear = (key: string, on: boolean) => {
    const next = clearList().filter((name) => name !== key)
    props.setField('clearSecrets', on ? [...next, key] : next)
    // A value typed before would be stored instead (the backend clears only a
    // blank field), so clearing also empties the now-disabled control.
    if (on) {
      props.setField(key, '')
    }
  }

  // Puts the field back to the value the dialog opened with and drops its
  // pending clear and error. Unless "Show all fields" is on, the row then
  // goes, so focus moves to the type select that made the field unused.
  const discard = (field: TicketSystemField) => {
    const key = field.key
    props.setField(key, props.initial[key] ?? '')
    props.setField('clearSecrets', clearList().filter((name) => name !== key))
    if (props.errors[key] !== undefined) {
      props.clearError(key)
    }

    setAnnouncement(m.admin_ts_discarded({ label: ticketSystemFieldLabel(key) }))
    document.getElementById(`${prefix}-${showAll() ? key : 'type'}`)?.focus()
  }

  function renderRow(field: TicketSystemField): JSX.Element {
    const key = field.key
    const controlId = `${prefix}-${key}`
    const hintId = `${controlId}-hint`
    const errorId = `${controlId}-error`
    const unusedId = `${controlId}-unused`
    const label = () => ticketSystemFieldLabel(key)
    // Rendered although the combination does not use it ("Show all fields" or
    // something the save would act on): marked as such.
    const unused = () => visibilityOf(field, combo(), context()) === 'hidden'
    const required = () => isRequiredNow(field, combo(), context())
    const error = () => props.errors[key]
    const helpOpen = () => showHelp() || openHelp()[key] === true
    const clearing = () => clearList().includes(key)
    const describedBy = () => [error() !== undefined ? errorId : '', unused() ? unusedId : '', hintId].filter((id) => id !== '').join(' ')
    const placeholder = () => (field.secret === true && context().editing && (hasStoredSecret(field, context()) || field.legacy === true) ? m.admin_ts_keep_placeholder() : undefined)
    const text = () => str(props.values[key])
    const common = () => ({
      id: controlId,
      'aria-describedby': describedBy(),
      'aria-invalid': error() !== undefined ? ('true' as const) : undefined,
      'aria-required': required() ? ('true' as const) : undefined,
    })
    const rowClass = () => [
      'field ts-field',
      field.control === 'textarea' ? 'is-textarea' : '',
      field.control === 'checkbox' ? 'is-check' : '',
      unused() ? 'is-unused' : '',
    ].filter((name) => name !== '').join(' ')

    return (
      <div class={rowClass()} data-field={key}>
        <div class="ts-labelcell">
          <label class="field-label" for={controlId}>
            {label()}
            <Show when={required()}>
              <span class="req" aria-hidden="true">*</span>
            </Show>
          </label>
          <Show when={!showHelp()}>
            <button
              type="button"
              class="field-help ts-info"
              aria-expanded={helpOpen() ? 'true' : 'false'}
              aria-controls={hintId}
              aria-label={m.admin_ts_help_for({ label: label() })}
              title={m.admin_ts_help_for({ label: label() })}
              onClick={() => setOpenHelp((open) => ({ ...open, [key]: open[key] !== true }))}
            >
              ⓘ
            </button>
          </Show>
          <Show when={unused()}>
            <span class="ts-unused" id={unusedId}>
              {field.legacy === true ? m.admin_ts_not_used_any() : m.admin_ts_not_used_for({ combo: comboLabel(combo()) })}
            </span>
          </Show>
        </div>
        <div class="ts-ctl">
          <Switch>
            <Match when={key === 'type'}>
              <select {...common()} onInput={(event) => set('type', event.currentTarget.value)}>
                <For each={[['JIRA', m.admin_ts_type_jira()], ['OTRS', 'OTRS'], ['FRESHDESK', 'Freshdesk']]}>
                  {([value, name]) => <option value={value} selected={value === (str(props.values.type) || 'JIRA')}>{name}</option>}
                </For>
              </select>
            </Match>
            <Match when={key === 'deploymentType'}>
              <select {...common()} onInput={(event) => set('deploymentType', event.currentTarget.value)}>
                <For each={[['SERVER', m.admin_ts_deploy_server()], ['CLOUD', m.admin_ts_deploy_cloud()]]}>
                  {([value, name]) => <option value={value} selected={value === (str(props.values.deploymentType) || 'SERVER')}>{name}</option>}
                </For>
              </select>
            </Match>
            <Match when={key === 'sync_default_activity'}>
              {/* `selected` per option, not `value` on the select: the activities
                  load asynchronously, and a value set before its option exists is lost. */}
              <select {...common()} onInput={(event) => set(key, Number(event.currentTarget.value))}>
                <option value={0} selected={Number(props.values[key] ?? 0) === 0}>—</option>
                <For each={props.options('activities')}>
                  {(option) => <option value={option.id} selected={option.id === Number(props.values[key] ?? 0)}>{option.label}</option>}
                </For>
              </select>
            </Match>
            <Match when={key === 'callbackUrl'}>
              <input {...common()} type="text" readonly value={jiraCallbackUrl()} />
            </Match>
            <Match when={key === 'cloudId'}>
              <input {...common()} type="text" readonly value={text() === '' ? m.admin_ts_cloud_id_unresolved() : text()} />
            </Match>
            <Match when={field.control === 'checkbox'}>
              <input {...common()} type="checkbox" checked={Boolean(props.values[key])} onInput={(event) => set(key, event.currentTarget.checked)} />
            </Match>
            <Match when={field.control === 'textarea'}>
              <textarea
                {...common()}
                rows={5}
                spellcheck={false}
                autocomplete="off"
                placeholder={placeholder()}
                disabled={clearing()}
                value={text()}
                onInput={(event) => set(key, event.currentTarget.value)}
              />
            </Match>
            <Match when={field.control === 'password'}>
              <input
                {...common()}
                type="password"
                autocomplete="new-password"
                placeholder={placeholder()}
                disabled={clearing()}
                value={text()}
                onInput={(event) => set(key, event.currentTarget.value)}
              />
            </Match>
            <Match when={true}>
              <input
                {...common()}
                type="text"
                autocomplete="off"
                spellcheck={false}
                placeholder={placeholder()}
                disabled={clearing()}
                value={text()}
                onInput={(event) => set(key, event.currentTarget.value)}
              />
            </Match>
          </Switch>
          <Show when={error()}>
            <p class="field-error" id={errorId}>{error()}</p>
          </Show>
          <Show when={unused() && carries(field)}>
            <button type="button" class="link-button ts-discard" aria-label={m.admin_ts_discard_for({ label: label() })} onClick={() => discard(field)}>
              {m.admin_ts_discard()}
            </button>
          </Show>
          <Show when={field.secret === true && context().editing && (showAll() || clearing())}>
            <label class="ts-clear">
              <input type="checkbox" checked={clearing()} onChange={(event) => toggleClear(key, event.currentTarget.checked)} />
              {m.admin_ts_clear_stored()}
            </label>
          </Show>
        </div>
        <p class="field-hint" id={hintId} hidden={!helpOpen()}>
          <HintText text={ticketSystemFieldHint(field, combo(), context())} />
        </p>
      </div>
    )
  }

  return (
    <div class="ts-form">
      <div class="ts-formbar">
        <label class="ts-toggle">
          <input type="checkbox" checked={showHelp()} onChange={(event) => toggleHelp(event.currentTarget.checked)} />
          {m.admin_ts_show_help()}
        </label>
        <label class="ts-toggle">
          <input type="checkbox" checked={showAll()} onChange={(event) => setShowAll(event.currentTarget.checked)} />
          {m.admin_ts_show_all()}
        </label>
      </div>
      <p class="ts-legend">
        <span class="req" aria-hidden="true">*</span> {m.admin_ts_required()}
      </p>
      <Show when={switchNote() !== ''}>
        <p class="ts-note">{switchNote()}</p>
      </Show>
      <For each={TICKET_SYSTEM_FIELDS.filter((field) => field.group === 'general')}>
        {(field) => (
          <Show when={shown(field)}>
            {renderRow(field)}
          </Show>
        )}
      </For>
      <For each={GROUPS}>
        {(group) => {
          const fields = TICKET_SYSTEM_FIELDS.filter((field) => field.group === group.group)

          return (
            <Show when={fields.some(shown)}>
              <fieldset class="ts-group" data-group={group.group}>
                <legend>{group.legend()}</legend>
                <For each={fields}>
                  {(field) => (
                    <Show when={shown(field)}>
                      {renderRow(field)}
                    </Show>
                  )}
                </For>
              </fieldset>
            </Show>
          )
        }}
      </For>
      <p class="visually-hidden" aria-live="polite">{announcement()}</p>
    </div>
  )
}
