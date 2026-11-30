/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createEffect, createSignal, createUniqueId, For, onCleanup, onMount, Show } from 'solid-js'

import { m } from '../paraglide/messages.js'

/**
 * "Fit columns to width" toolbar control of the admin grids (#1027): a native
 * checkbox (its on/off state is exposed by the platform, so no aria-pressed),
 * a disclosure that says how many columns are hidden and lists them with a way
 * to show them all, and a polite live region for changes of the hidden set.
 */
export function AdminFitControl(props: Readonly<{
  checked: boolean
  onToggle: (on: boolean) => void
  /** Labels of the columns hidden right now, in visual order. */
  hiddenLabels: readonly string[]
  /** Text for the live region; empty until something changed. */
  announcement: string
}>) {
  const panelId = createUniqueId()
  const [open, setOpen] = createSignal(false)
  let box: HTMLDivElement | undefined
  let checkbox: HTMLInputElement | undefined
  let disclosure: HTMLButtonElement | undefined
  let showAll: HTMLButtonElement | undefined

  function close(focusDisclosure: boolean): void {
    if (!open()) {
      return
    }
    setOpen(false)
    if (focusDisclosure) {
      disclosure?.focus()
    }
  }

  // Nothing hidden any more → the status (and its panel) goes away.
  createEffect(() => {
    if (props.hiddenLabels.length === 0) {
      setOpen(false)
    }
  })

  onMount(() => {
    const onDocumentClick = (event: MouseEvent): void => {
      if (open() && box !== undefined && event.target instanceof Node && !box.contains(event.target)) {
        close(false)
      }
    }
    document.addEventListener('click', onDocumentClick)
    onCleanup(() => document.removeEventListener('click', onDocumentClick))
  })

  return (
    <div
      class="admin-fit"
      ref={(el) => { box = el }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open()) {
          event.preventDefault()
          event.stopPropagation()
          close(true)
        }
      }}
    >
      <label class="field-check admin-fit-toggle">
        <input
          ref={(el) => { checkbox = el }}
          type="checkbox"
          checked={props.checked}
          onChange={(event) => props.onToggle(event.currentTarget.checked)}
        />
        <span>{m.admin_fit_columns()}</span>
      </label>
      <Show when={props.hiddenLabels.length > 0}>
        <span class="admin-fit-status">
          <button
            ref={(el) => { disclosure = el }}
            type="button"
            class="link-button admin-fit-disclosure"
            aria-expanded={open() ? 'true' : 'false'}
            aria-controls={panelId}
            onClick={() => {
              const next = !open()
              setOpen(next)
              if (next) {
                showAll?.focus()
              }
            }}
          >
            {m.admin_fit_hidden_count({ count: String(props.hiddenLabels.length) })}
            {/* A real (aria-hidden) element, not ::after: generated content
                would become part of the button's accessible name. */}
            <span class="admin-fit-caret" aria-hidden="true">{open() ? '▴' : '▾'}</span>
          </button>
          <div id={panelId} class="admin-fit-panel" hidden={!open()}>
            <p>{m.admin_fit_hidden_title()}</p>
            <ul class="admin-fit-list">
              <For each={props.hiddenLabels}>{(label) => <li>{label}</li>}</For>
            </ul>
            <p class="admin-fit-hint">{m.admin_fit_hidden_hint()}</p>
            <button
              ref={(el) => { showAll = el }}
              type="button"
              class="action-button"
              onClick={() => {
                setOpen(false)
                props.onToggle(false)
                checkbox?.focus()
              }}
            >
              {m.admin_fit_show_all()}
            </button>
          </div>
        </span>
      </Show>
      <span class="visually-hidden" role="status" aria-live="polite">{props.announcement}</span>
    </div>
  )
}
