/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { JSX } from 'solid-js'

import type { NamedOption } from '../api/queries'

/** Named, shared dropdown sources an admin form field can reference. */
export type OptionSource = 'customers' | 'projects' | 'users' | 'teams' | 'ticketSystems' | 'activities'

/** Size class of a grid column: decides its minimum (truncation) width, see
 *  MIN_REM in lib/adminColumnFit.ts. `text` columns are free text; the first
 *  one takes the width left over once every column shows its full content. */
export type ColumnSize = 'flag' | 'num' | 'date' | 'code' | 'list' | 'enum' | 'user' | 'rel' | 'rel-wide' | 'text'

export interface ColumnDef {
  key: string
  label: () => string
  /** Size class; defaults to `flag` for boolean, `num` for right-aligned, else `text`. */
  size?: ColumnSize
  /** Hiding priority for "fit columns to width": 1 (default) is never hidden,
   *  higher numbers are hidden first while the grid does not fit. */
  priority?: number
  /** Render a cell from the raw row object (e.g. id→name). For a `boolean`
   *  column this is the (invisible) sort key only — the cell shows a dot. */
  render?: (row: Record<string, unknown>, options: OptionLookup) => string
  /** Cell/header alignment. Numbers → 'right', booleans → 'center'. */
  align?: 'left' | 'right' | 'center'
  /** Render the cell as an on/off indicator (green dot for true, empty for
   *  false) instead of text; `render` still supplies the sort key. */
  boolean?: boolean
  /** Flag the cell with a warning marker (e.g. a duplicate abbreviation that
   *  needs cleaning up). Display-only — does not affect sort/filter/CSV. */
  warn?: (row: Record<string, unknown>) => boolean
}

export type FieldType = 'text' | 'password' | 'number' | 'checkbox' | 'date' | 'select' | 'multiselect' | 'textarea'

export interface FieldDef {
  name: string
  label: () => string
  type: FieldType
  required?: boolean
  /** For select/multiselect: a static list or a shared source name. */
  staticOptions?: { value: string | number; label: () => string }[]
  source?: OptionSource
  /** Disable when editing an existing record (e.g. a project's customer). */
  lockedOnEdit?: boolean
  /** A select whose option values are strings (e.g. locale, user type). */
  stringValue?: boolean
  /** A select that offers only active options (hides deactivated users), while
   *  keeping whatever is already assigned so an edit doesn't silently drop it. */
  activeOnly?: boolean
  /** Optional explanatory tooltip shown as an ⓘ next to the field label. */
  help?: () => string
  /**
   * For a `date` field only: opt into the enhanced inline date editor — a
   * body-portalled calendar popover (mouse) plus "type-the-day" autocomplete
   * (partial input like "7" completes to today's month/year on commit) with a
   * grey ghost preview while typing. Off by default so admin date cells stay a
   * plain ISO text input; set true only for the worklog date column.
   */
  enhancedDate?: boolean
}

export type FormValues = Record<string, string | number | boolean | number[] | string[]>

/** What the shell hands an entity's own dialog body (see `formBody`). */
export interface EntityFormBodyProps {
  values: FormValues
  /** The values the dialog opened with: the stored record, or the add defaults. */
  initial: FormValues
  setField: (name: string, value: FormValues[string]) => void
  options: OptionLookup
  /** Client-side errors from `validate`, field name → message. */
  errors: Record<string, string>
  clearError: (name: string) => void
}

export interface EntityDescriptor {
  key: string
  title: () => string
  /** GET list endpoint and the row-wrap key (e.g. 'user' for {user:{…}}). */
  listEndpoint: string
  rowKey: string
  saveEndpoint: string
  deleteEndpoint: string
  columns: ColumnDef[]
  fields: FieldDef[]
  /** Optional one- or two-line intro shown above the grid, explaining the entity. */
  description?: () => string
  /** A human label for a row, used in the delete confirmation. */
  rowLabel: (row: Record<string, unknown>) => string
  /** Map a list row's inner object to initial form values (add → {}). */
  toForm: (row: Record<string, unknown> | null) => FormValues
  /** Build the JSON save payload from the submitted form values. */
  toPayload: (values: FormValues) => Record<string, unknown>
  /**
   * Optional dialog body replacing the generic field list, for a form whose
   * fields depend on each other (ticket systems: type × deployment type).
   * `fields` still drive the inline grid editing.
   */
  formBody?: (props: EntityFormBodyProps) => JSX.Element
  /** Optional client-side checks run before the dialog saves; field name → message. */
  validate?: (values: FormValues, initial: FormValues) => Record<string, string>
  /** Wider dialog, for a form laid out as label | control | help rows. */
  wideForm?: boolean
  /**
   * When false, existing rows cannot be edited — no inline cell editing and no
   * per-row Edit button (e.g. immutable, create-and-delete-only entities).
   * Adding and deleting still apply. Defaults to true.
   */
  editable?: boolean
  /**
   * Build the delete payload from a list row. Defaults to `{ id: row.id }`;
   * override for entities keyed by something other than a numeric id.
   */
  deletePayload?: (row: Record<string, unknown>) => Record<string, unknown>
  /**
   * Optional bulk import from a feed URL or an uploaded file — used by
   * Holidays (iCal). Renders an Import button that opens a dialog and POSTs
   * multipart (`url` and/or `file`) to `endpoint`, then refreshes the list.
   * All labels live here so the shell component stays entity-agnostic.
   */
  importAction?: ImportAction
  /**
   * Optional admin break-glass (ADR-018): when set, a row with `totp_enabled` or
   * a non-zero `passkeys` count gets a per-row "Reset 2FA" button that POSTs
   * `{ id }` here to clear that user's TOTP secret, backup codes AND passkeys
   * (recovery for a lost authenticator or passkey device).
   */
  resetTwoFactorEndpoint?: string
  /**
   * Optional per-row "Sync subtickets" action (Projects): re-pull the project's
   * Jira sub-issues into the read-only `subtickets` column. The path carries the
   * row id, so this builds the endpoint per row; the shell POSTs to it, then
   * refreshes the list. Requires a ticket system on the project (the server 400s
   * otherwise, surfaced inline).
   */
  syncSubticketsEndpoint?: (row: Record<string, unknown>) => string
  /**
   * Optional toolbar "Sync all subtickets" action (Projects): POST here to sync
   * every project's subtickets in one pass, then refresh. Confirmed first — it
   * fans out to the ticket system for all projects and can take a while.
   */
  syncAllSubticketsEndpoint?: string
}

export interface ImportAction {
  endpoint: string
  /** Accept attribute for the file input, e.g. '.ics,text/calendar'. */
  fileAccept: string
  label: () => string
  hint: () => string
  urlLabel: () => string
  fileLabel: () => string
  busyLabel: () => string
  needsInput: () => string
  /** Success notice from the {imported, updated} counts the endpoint returns. */
  done: (counts: { imported: number; updated: number }) => string
  error: () => string
}

/** Resolves an OptionSource to its loaded options (for column renderers). */
export type OptionLookup = (source: OptionSource) => NamedOption[]
