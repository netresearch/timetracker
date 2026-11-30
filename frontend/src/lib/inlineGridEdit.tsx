/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createMemo, createSignal, createUniqueId, For, Match, onCleanup, onMount, Show, Switch, type Accessor } from 'solid-js'
import { createStore, produce } from 'solid-js/store'

import type { FieldDef, FormValues, OptionLookup } from '../admin/types'
import { DatePopover } from '../components/DatePopover'
import { isRealIsoDate, type DateFormatPref } from './dateFormat'
import { dateGhost, parseDateInput } from './dateInput'
import { isoDate } from './format'
import { getEnterBehavior } from './gridEditPref'
import type { ActivateKey, GridMoveHandle } from './gridNavigation'
import { m } from '../paraglide/messages.js'

/** Where the grid cursor goes after a cell commits. */
type CommitDirection = 'down' | 'left' | 'right' | 'stay' | 'next'

export type Row = Record<string, unknown>

// The inline grid date editor is ISO-only: it shows the ISO value + a fixed
// "YYYY-MM-DD" placeholder, so it must PARSE keystrokes ISO-first regardless of
// the user's display-format preference (which only governs read-only leaves and
// the modal form). Pinning to this pref keeps the parse order matching the
// affordance the cell shows.
const ISO_PREF: DateFormatPref = { mode: 'iso', pattern: '' }

// Field types that get a compact in-cell editor; everything else (multiselect,
// locked relation columns) stays modal-only.
export const INLINE_TYPES = new Set<FieldDef['type']>(['text', 'number', 'date', 'checkbox', 'select', 'multiselect'])

// Single-line editors that overlay the cell (absolutely positioned over a hidden
// "ghost" of the value, which holds the column width) so opening them can't make
// the auto-layout table re-flow the column. Checkbox and multiselect editors stay
// in flow (they aren't single-line text and size differently).
export const INLINE_OVERLAY_TYPES = new Set<FieldDef['type']>(['text', 'number', 'date'])

/** Shared option resolution for both the modal FieldControl and the inline
 *  editor, so relation/static dropdowns stay identical in either surface. */
export function fieldSelectOptions(field: FieldDef, options: OptionLookup): { value: string | number; label: string }[] {
  if (field.staticOptions) {
    return field.staticOptions.map((option) => ({ value: option.value, label: option.label() }))
  }

  return field.source ? options(field.source).map((option) => ({ value: option.id, label: option.label })) : []
}

/** A select/multiselect cell value → the list of chip values to render. A single
 *  select is one chip; "none" (0 / '' / null) is no chips. */
export function chipValues(raw: unknown): (string | number)[] {
  if (Array.isArray(raw)) {
    return raw as (string | number)[]
  }
  if (raw === undefined || raw === null || raw === '' || raw === 0) {
    return []
  }

  return [raw as string | number]
}

/** Read-only chips for a select/multiselect column in display mode, so reference
 *  columns read as chips (visually distinct from free text) in both grids. */
export function ReadonlyChips(props: Readonly<{ values: (string | number)[]; options: { value: string | number; label: string }[] }>) {
  const labelOf = (value: string | number): string => props.options.find((option) => String(option.value) === String(value))?.label ?? String(value)

  return (
    <span class="inline-tags is-readonly">
      <For each={props.values}>
        {(value) => <span class="tag"><span class="tag-label">{labelOf(value)}</span></span>}
      </For>
    </span>
  )
}

/**
 * Compact in-cell editor for inline (spreadsheet-style) editing. It owns its
 * keys: Enter commits (direction from the user's preference), Tab/Shift+Tab
 * commit and move right/left, Escape cancels; all four stopPropagation so
 * neither the grid nor the global shortcut handler sees them. Blur commits in
 * place (click-away). The value is coerced back to the field's payload type on
 * commit, matching FieldControl.
 */
export function InlineEditor(props: {
  field: FieldDef
  label: string
  initial: FormValues[string]
  seed?: string
  /** Shown in the empty input. The grouped worklog has no column headings over
   *  its fields, so without it a blank editor says nothing about what belongs in
   *  it. Ignored for a date (which states its format instead). */
  placeholder?: string
  options: OptionLookup
  onCommit: (value: FormValues[string], direction?: CommitDirection) => void
  onCancel: () => void
}) {
  const isCheckbox = (): boolean => props.field.type === 'checkbox'
  // Enhanced date cell (opt-in): calendar popover + type-the-day autocomplete.
  const isEnhancedDate = (): boolean => props.field.type === 'date' && props.field.enhancedDate === true
  const [value, setValue] = createSignal<string | boolean>(isCheckbox() ? Boolean(props.initial) : String(props.initial ?? ''))
  let control: HTMLInputElement | HTMLSelectElement | undefined
  // Stable id linking the date input to its visually-hidden format hint, so the
  // required YYYY-MM-DD format is announced (a placeholder alone is not reliable).
  const dateHintId = createUniqueId()
  // Calendar popover open state (enhanced date only).
  const [calOpen, setCalOpen] = createSignal(false)
  // "Now" for the calendar + autocomplete — the same source the grid uses, so a
  // frozen clock in tests is honoured.
  const today = (): string => isoDate(new Date())
  // Guards against a second commit: the keydown move already committed, and the
  // editor then unmounts and blurs — the blur must not re-commit.
  let done = false

  function coerced(): FormValues[string] {
    if (isCheckbox()) {
      return value() as boolean
    }
    const raw = value() as string
    // Enhanced date: a value already in ISO shape commits verbatim; otherwise run
    // type-the-day completion ("7" → the 7th of today's month/year, "" → today).
    // A completion that isn't a real date falls through as the raw text so the
    // host's own validation flags it (no auto-save) rather than saving garbage.
    if (isEnhancedDate()) {
      return isRealIsoDate(raw) ? raw : (parseDateInput(raw, today(), ISO_PREF) ?? raw)
    }
    if (props.field.type === 'number' || (props.field.type === 'select' && props.field.stringValue !== true)) {
      return Number(raw)
    }

    return raw
  }

  // Grey ghost of the completed date while typing a partial value (enhanced date
  // only) — shown only when the completion differs from what's typed, so a fully
  // typed date shows no redundant echo. Reads the value signal, so it re-renders
  // as the user types without disturbing the typed text. ISO-pinned to match the
  // cell's ISO value + placeholder (see ISO_PREF).
  const dateGhostText = createMemo(() => (isEnhancedDate() ? dateGhost(value() as string, today(), ISO_PREF) : ''))

  const finish = (direction?: CommitDirection) => {
    if (done) {
      return
    }
    done = true
    props.onCommit(coerced(), direction)
  }
  const cancel = () => {
    if (done) {
      return
    }
    done = true
    props.onCancel()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      // 'next' = Enter: the controller guides to the next required field on an
      // incomplete row, else falls back to the user's stay/down preference. Tab
      // below always advances, so the user keeps an explicit move key.
      finish('next')
    } else if (event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      finish(event.shiftKey ? 'left' : 'right')
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      // The input keeps focus while the calendar is open (autoFocus=false), so its
      // own keydown owns Escape: the first Escape closes ONLY the calendar (typed
      // text survives), a second Escape cancels the cell edit.
      if (isEnhancedDate() && calOpen()) {
        setCalOpen(false)

        return
      }
      cancel()
    }
  }

  onMount(() => {
    if (props.seed !== undefined && control instanceof HTMLInputElement) {
      setValue(props.seed)
    }
    control?.focus()
  })

  return (
    <Switch>
      <Match when={isCheckbox()}>
        <input
          ref={(el) => { control = el }}
          type="checkbox"
          class="inline-editor inline-check"
          aria-label={props.label}
          checked={value() as boolean}
          onInput={(e) => setValue(e.currentTarget.checked)}
          onKeyDown={onKeyDown}
          onBlur={() => finish()}
        />
      </Match>
      <Match when={isEnhancedDate()}>
        {/* ISO text input (kept yyyy-mm-dd throughout, like the plain date cell)
            with a body-portalled calendar and type-the-day autocomplete layered
            on top. The trigger + calendar preventDefault their mousedown so a
            click never blurs the input (which would finish() + unmount the editor
            before the click resolves); autoFocus={false} keeps the input focused
            when the popover opens so the same race can't happen on open. */}
        {/* Variant-A editor (design #572): a distinct accent-bordered pill that
            breaks OUT of the narrow date column and overlays the neighbours
            (with a shadow), so the digits, the grey completion ghost and the
            calendar trigger all get room. It stays position:absolute, so the
            hidden .inline-ghost still holds the column width — no table reflow. */}
        <span class="inline-date-editor">
          <input
            ref={(el) => { control = el }}
            type="text"
            placeholder="YYYY-MM-DD"
            aria-describedby={dateHintId}
            class="inline-editor inline-date-input"
            aria-label={props.label}
            value={value() as string}
            onInput={(e) => setValue(e.currentTarget.value)}
            onKeyDown={onKeyDown}
            // Blur commits (click-away) — EXCEPT when focus moves into the calendar,
            // which is body-portalled: the calendar's Today link / arrow nav call
            // button.focus() programmatically, and committing a partial value there
            // would tear the editor down. Only a real focus-OUT commits.
            onBlur={(event) => {
              const next = (event.relatedTarget as HTMLElement | null) ?? (document.activeElement as HTMLElement | null)
              if (next?.closest('[data-date-popup]')) {
                return
              }
              finish()
            }}
          />
          <Show when={dateGhostText() !== ''}>
            <span class="inline-date-ghost" aria-hidden="true">{dateGhostText()}</span>
          </Show>
          <DatePopover
            open={calOpen()}
            onOpenChange={setCalOpen}
            triggerClass="inline-date-trigger"
            triggerTabIndex={-1}
            autoFocus={false}
          // The focused input owns Escape (first closes the calendar, a second
          // cancels), and closing must not restore focus to the trigger — either
          // would blur the input into a premature commit / cell cancel.
          closeOnEscape={false}
          restoreFocus={false}
          value={isRealIsoDate(value() as string) ? value() as string : ''}
          todayIso={today()}
          // Selecting a day fills the ISO value and commits through the same
          // guarded finish() as the keyboard path (the 'done' guard makes this a
          // single commit, never a double).
          onSelect={(iso) => { setValue(iso); setCalOpen(false); finish() }}
          />
        </span>
        <span id={dateHintId} class="visually-hidden">{m.tracking_date_format_hint()}</span>
      </Match>
      <Match when={true}>
        <input
          ref={(el) => { control = el }}
          // Dates use a text input with the ISO value, not type="date": a native
          // date control renders in the browser's locale (mm/dd/yyyy, dd.mm.yyyy),
          // which changes the format on edit. Text keeps it yyyy-mm-dd throughout.
          type={props.field.type === 'number' ? 'number' : 'text'}
          placeholder={props.field.type === 'date' ? 'YYYY-MM-DD' : props.placeholder}
          aria-describedby={props.field.type === 'date' ? dateHintId : undefined}
          class="inline-editor"
          aria-label={props.label}
          value={value() as string}
          onInput={(e) => setValue(e.currentTarget.value)}
          onKeyDown={onKeyDown}
          onBlur={() => finish()}
        />
        <Show when={props.field.type === 'date'}>
          <span id={dateHintId} class="visually-hidden">{m.tracking_date_format_hint()}</span>
        </Show>
      </Match>
    </Switch>
  )
}

const idOf = (row: object): number => Number((row as { id?: unknown }).id)

export interface InlineGridEditConfig<R extends object> {
  /** Reactive list of the rows currently shown (keyed by a numeric `id`). */
  rows: Accessor<readonly R[]>
  /** The field backing a column key (drives the editor type), or undefined. */
  fieldFor: (colKey: string) => FieldDef | undefined
  /** Whether a column can be edited in place (vs modal-only / read-only). */
  isInlineEditable: (colKey: string) => boolean
  /** The edit targets a cell holds, in the order it shows them. A composite cell
   *  (the worklog's grouped view puts customer, project and activity in one cell)
   *  answers with each field it renders; everything else answers with its own key,
   *  which is the default. Tab, Enter's guided fill and the activation path walk
   *  THESE, so a field that is not a column of its own is still reachable — and a
   *  cell that shows nothing on this row (a block continuation) answers with an
   *  empty list and is skipped. */
  cellFields?: (colKey: string, rowId: number) => string[]
  /** The order Tab and Enter's guided fill walk a row's fields in, when the layout
   *  is not it. A layout that regroups columns (the worklog's grouped view puts the
   *  time between the activity and the description) would otherwise dictate the
   *  keyboard order too; a field not listed keeps its place after the listed ones,
   *  in layout order. */
  fieldOrder?: readonly string[]
  /** Seed a fresh draft from a row (the editable form values). */
  seedDraft: (row: R) => FormValues
  /** Persist one row's draft (POST + refetch); rejects to surface a row error.
   *  May resolve with the row's PERSISTED id when the save re-keys it (a new
   *  row's temp id → its server id) so the controller can follow the row. */
  saveRow: (draft: FormValues, row: R) => Promise<number | void>
  /** Fallback for activating a non-inline column (e.g. open a modal); return
   *  true if it handled the activation. */
  onModalActivate?: (row: R) => boolean
  /** Called right after a cell commits, so the host can derive sibling draft
   *  fields (e.g. a ticket → project/customer mapping). */
  onCommit?: (id: number, colKey: string, value: FormValues[string]) => void
  /** Called after a successful row save (e.g. a toast), with the row's id as
   *  `saveRow` resolved it (the persisted id), else the row's own id. Several
   *  rows can save at once, so a host that keeps per-save state keys it by id. */
  onSaved?: (rowId: number) => void
  /** Map a save error to a per-row message. Defaults to the generic load error. */
  saveErrorMessage?: (error: unknown) => string
  /** The column keys whose draft value is missing/invalid (empty array = the row
   *  is complete and may auto-save). Drives the per-cell invalid hint and gates
   *  auto-save on completeness. Omit to disable auto-save (save on leave/force). */
  invalidFields?: (draft: FormValues, row: R) => string[]
  /** Whether a row has never been persisted (e.g. a brand-new work-log row with a
   *  temporary id). A new row's seed IS its content, so "draft equals seed" is not
   *  a no-op — it must still save once complete (see #495). Omit for grids that
   *  never create in-place new rows (the default: no row is treated as new). */
  isNewRow?: (row: R) => boolean
  /** The column to continue editing in after an Enter-triggered save persists a
   *  NEW row under a fresh id (saveRow resolved with a different id): the re-key
   *  unmounts the temp row, which would otherwise end the edit session and strand
   *  focus on <body> (#588). Omit to keep the edit session ending on save. */
  resumeColAfterCreate?: string
}

/**
 * The spreadsheet-style inline-edit controller shared by the admin grid and the
 * work-log grid. gridNav stays the single roving-tabindex/ARIA owner; this owns
 * per-row drafts (keyed by `id`) and saves the whole row once focus leaves it.
 * Create it inside a component (it registers reactive state + onCleanup).
 */
export function createInlineGridEdit<R extends object>(config: InlineGridEditConfig<R>) {
  const [editCell, setEditCell] = createSignal<{ rowId: number; colKey: string } | null>(null)
  const [drafts, setDrafts] = createStore<Record<number, FormValues>>({})
  const [savingRows, setSavingRows] = createStore<Record<number, boolean>>({})
  const [rowErrors, setRowErrors] = createStore<Record<number, string>>({})
  // Per-row list of missing/invalid column keys, for the quiet (border) hint
  // shown while auto-saving — never a blocking error message.
  const [fieldHints, setFieldHints] = createStore<Record<number, string[]>>({})
  let seedChar: string | undefined
  let moveHandle: GridMoveHandle | null = null
  let tableEl: HTMLElement | undefined
  let lastFocusedRowId: number | null = null
  // Select commits whose post-commit move has not run yet (see commitCell).
  let pendingMoves = 0
  // Non-reactive snapshot of the row a draft was seeded from, so a pending edit
  // can still save on unmount even if the parent already cleared the rows list
  // (e.g. route/tab change) — rowById() would then return undefined.
  const originalRows = new Map<number, R>()
  // Rows whose next successful save should resume the edit session (#588). The
  // intent must stick to the ROW, not to one flushRow call: the Enter commit's
  // flush can find an earlier flush still in flight (e.g. a row-leave flush the
  // server rejects as incomplete) and bail on the savingRows guard — the save
  // that finally persists the row then runs from the follow-up refreshHints,
  // which doesn't carry the flag.
  const resumePending = new Set<number>()

  const rowById = (id: number): R | undefined => originalRows.get(id) ?? config.rows().find((row) => idOf(row) === id)

  // The row merged with its pending draft, so edited-but-unsaved cells render
  // current values without touching the query cache.
  const overlayRow = (row: R): R => {
    const draft = drafts[idOf(row)]

    return draft !== undefined ? { ...row, ...draft } as R : row
  }

  const isEditing = (id: number, colKey: string): boolean => {
    const cell = editCell()

    return cell !== null && cell.rowId === id && cell.colKey === colKey
  }

  const draftValue = (id: number, colKey: string): FormValues[string] | undefined => drafts[id]?.[colKey]

  // A draft is only "dirty" when it actually differs from the row it was seeded
  // from. Entering a cell seeds a draft (so the editor + overlay work), but that
  // alone is not a change — comparing against a fresh seed keeps the dirty cues
  // (warning tint, disk button) and the save off until the user really edits.
  const rowDirty = (id: number): boolean => {
    const draft = drafts[id]
    if (draft === undefined) {
      return false
    }
    const row = rowById(id)
    return row !== undefined && JSON.stringify(draft) !== JSON.stringify(config.seedDraft(row))
  }
  const isDirty = rowDirty

  // A never-persisted row whose draft is complete must still be saved even though
  // it equals its seed — the seed IS its content (e.g. a "Continue" row pre-filled
  // from another entry). Without this, such a row reads as a clean no-op and is
  // silently discarded instead of saved (#495). An incomplete new row is NOT
  // persisted here, so an abandoned blank row is dropped quietly rather than
  // raising a validation error.
  const isNewAndComplete = (id: number, row: R): boolean => {
    if (config.isNewRow?.(row) !== true) {
      return false
    }
    const draft = drafts[id]

    return draft !== undefined
      && (config.invalidFields === undefined || config.invalidFields(draft, row).length === 0)
  }

  // Drop a row's draft + field-hints + original-row snapshot — the teardown
  // shared by save-success, modal take-over, reset, and the clean-up of an
  // unchanged draft. (rowErrors is cleared separately, only where it applies.)
  // A dropped draft has nothing left to save, so a pending resume intent (#588)
  // dies with it — flushRow's success path consumes its own intent BEFORE this.
  function clearDraftState(id: number): void {
    setDrafts(produce((store) => { delete store[id] }))
    setFieldHints(produce((store) => { delete store[id] }))
    originalRows.delete(id)
    resumePending.delete(id)
  }

  // Drop a draft that ended up identical to its original row (opened a cell and
  // left without changing it, or edited a value back) so the row shows no dirty
  // state and never triggers a no-op save.
  function discardIfClean(id: number): void {
    if (drafts[id] !== undefined && !rowDirty(id)) {
      clearDraftState(id)
    }
  }

  function beginEdit(id: number, colKey: string, char?: string): boolean {
    if (!config.isInlineEditable(colKey)) {
      return false
    }
    const row = rowById(id)
    if (row === undefined) {
      return false
    }
    if (drafts[id] === undefined) {
      setDrafts(id, config.seedDraft(row))
      originalRows.set(id, row)
    }
    const field = config.fieldFor(colKey)
    // Only text-like fields are seeded with the keystroke that opened them.
    seedChar = char !== undefined && (field?.type === 'text' || field?.type === 'number' || field?.type === 'date') ? char : undefined
    setRowErrors(id, '')
    setEditCell({ rowId: id, colKey })

    return true
  }

  // gridNav offers the focused cell on Enter/F2/printable; open an editor and
  // return true so the grid suppresses its default "focus first control".
  const onActivate = (cell: HTMLTableCellElement, key: ActivateKey, initial?: string): boolean => {
    const id = Number(cell.getAttribute('data-row-id'))
    const colKey = cell.getAttribute('data-col-key')
    if (!id || colKey === null) {
      return false
    }
    // A composite cell opens the first field it shows, so Enter is never a dead end.
    const fields = fieldsOfCell(colKey, id)
    if (fields.length > 0) {
      return beginEdit(id, fields[0]!, key === 'type' ? initial : undefined)
    }
    // A modal-only column (multiselect / locked relation) opens the full editor
    // on Enter/F2 so it stays reachable from the keyboard.
    if (config.fieldFor(colKey) !== undefined && key !== 'type' && config.onModalActivate !== undefined) {
      const row = rowById(id)
      if (row !== undefined) {
        return config.onModalActivate(row)
      }
    }

    return false
  }

  // Tab / Shift+Tab from an editor: move horizontally to the next INLINE-EDITABLE
  // cell and open its editor — so Tab walks across the row staying in edit mode
  // (the classic-grid behaviour), skipping non-editable cells (duration, actions)
  // and stopping at the row edge. Reads document.activeElement because the grid's
  // move handle is the single writer of focus + the roving tabindex.
  // The editable fields a cell holds; see config.cellFields.
  const fieldsOfCell = (colKey: string, rowId: number): string[] => {
    const declared = config.cellFields?.(colKey, rowId)
    if (declared !== undefined) {
      return declared.filter((key) => config.isInlineEditable(key))
    }

    return config.isInlineEditable(colKey) ? [colKey] : []
  }

  // One flat sequence of (cell, field) pairs in a row's reading order, so a field
  // inside a composite cell takes its turn like any other.
  const editTargets = (rowId: number): { colKey: string; field: string }[] => {
    // A hidden column (the admin grids' "fit columns to width") takes no turn.
    const inLayoutOrder = Array.from(tableEl?.querySelectorAll<HTMLElement>(`td[data-row-id="${rowId}"][data-col-key]:not([data-col-hidden])`) ?? [])
      .flatMap((td) => {
        const colKey = td.dataset.colKey

        return colKey === undefined ? [] : fieldsOfCell(colKey, rowId).map((field) => ({ colKey, field }))
      })
    const order = config.fieldOrder
    if (order === undefined) {
      return inLayoutOrder
    }
    const rank = (field: string): number => {
      const at = order.indexOf(field)

      return at === -1 ? order.length : at
    }

    // Array#sort is stable, so unlisted fields keep their layout order.
    return inLayoutOrder.sort((a, b) => rank(a.field) - rank(b.field))
  }

  // Step from the open field to the next one in the ROW's own sequence of edit
  // targets rather than walking cells: a composite cell holds several fields, and
  // a select commits from a body-portalled popup, after which the roving cell is no
  // longer a reliable account of where the user was (picking a customer then
  // skipped the project beside it and landed in the next cell).
  // Returns false when the open field is not one of the row's declared targets.
  function stepWithinRow(direction: 'left' | 'right', open: { rowId: number; colKey: string }): boolean {
    const targets = editTargets(open.rowId)
    const at = targets.findIndex((target) => target.field === open.colKey)
    if (at === -1) {
      return false
    }
    const next = at + (direction === 'right' ? 1 : -1)
    // Past the end: a row that has never been saved wraps to the other end of
    // itself (the worklog opens one on its ticket, in the middle of the sequence,
    // so fields lie behind it as well as ahead); any other row stops at the row
    // edge, as it always did.
    const wrapped = next < 0 || next >= targets.length
    if (wrapped) {
      const row = rowById(open.rowId)
      if (row === undefined || config.isNewRow?.(row) !== true) {
        return true // handled: the row edge is where Tab stops
      }
    }
    const target = wrapped
      ? (direction === 'right' ? targets[0] : targets.at(-1))
      : targets[next]
    if (target !== undefined && !(wrapped && target.field === open.colKey)) {
      moveHandle?.focusCell(open.rowId, target.colKey)
      beginEdit(open.rowId, target.field)
    }

    return true
  }

  function moveAndEdit(direction: 'left' | 'right', from?: { rowId: number; colKey: string }): void {
    // The field Tab left: commitCell clears the edit state before it moves, so the
    // caller passes what was open — reading editCell() here would always see null.
    const open = from ?? editCell()
    if (open !== null && stepWithinRow(direction, open)) {
      return
    }
    // The open field is not one of the row's declared targets (a host that declares
    // none, or a cell rendered outside the row): fall back to walking cells.
    const rovingCell = (): HTMLElement | null =>
      tableEl?.querySelector<HTMLElement>('td[tabindex="0"], th[tabindex="0"]') ?? null
    for (let i = 0; i < 30; i++) {
      const before = rovingCell()
      moveHandle?.move(direction)
      const cell = rovingCell()
      if (cell === null || cell === before) {
        return // clamped at the row edge — no editable cell that way
      }
      const colKey = cell.getAttribute('data-col-key')
      const id = Number(cell.getAttribute('data-row-id'))
      const fields = colKey === null ? [] : fieldsOfCell(colKey, id)
      // Entering a cell from the left opens its first field, from the right its last.
      const target = direction === 'right' ? fields[0] : fields.at(-1)
      if (id && target !== undefined) {
        beginEdit(id, target)

        return
      }
    }
  }

  // Enter on an INCOMPLETE row jumps to the next field that still needs input (a
  // required/invalid cell) and opens its editor — a guided fill flow. Forward-only
  // in the row's column order: it advances to the next required cell to the RIGHT of
  // the one just committed and never wraps back to an earlier cell (which would feel
  // like the cursor jumping backwards). Returns false when nothing required remains
  // to the right — Enter then follows the stay/down preference. A no-op when the
  // host provides no invalidFields.
  function moveToNextRequired(rowId: number, fromColKey: string): boolean {
    if (config.invalidFields === undefined || tableEl === undefined) {
      return false
    }
    const row = rowById(rowId)
    if (row === undefined) {
      return false
    }
    // A Tab out of an untouched field drops the row's draft again (it equalled its
    // seed), so read the row itself when there is none — otherwise the guided fill
    // silently stops exactly when it is most needed: on a fresh, empty row.
    const draft = drafts[rowId] ?? config.seedDraft(row)
    const invalid = new Set(config.invalidFields(draft, row))
    if (invalid.size === 0) {
      return false
    }
    const targets = editTargets(rowId)
    const from = targets.findIndex((target) => target.field === fromColKey)
    // Forward only, and never past the row's end: Enter guides, it does not cycle.
    // (Tab is what walks the whole row — see stepWithinRow. Wrapping here as well
    // opened an editor the caller had not asked for, which broke a flow that sets
    // the fields in its own order.)
    for (const target of targets.slice(from + 1)) {
      if (invalid.has(target.field)) {
        moveHandle?.focusCell(rowId, target.colKey)
        beginEdit(rowId, target.field)

        return true
      }
    }

    return false
  }

  function commitCell(value: FormValues[string], direction?: CommitDirection): void {
    const cell = editCell()
    if (cell === null) {
      return
    }
    setDrafts(cell.rowId, cell.colKey, value)
    // Let the host react to a commit (e.g. derive sibling fields from a ticket).
    config.onCommit?.(cell.rowId, cell.colKey, value)
    seedChar = undefined
    setEditCell(null)
    // If the net result equals the original row (no real change, or a value
    // edited back), drop the draft so the row stays clean — and refreshHints
    // then sees no draft and skips the (pointless) auto-save. A complete NEW row
    // is the exception: its seed IS its content, so dropping it here would discard
    // a pre-filled "Continue" entry instead of saving it (#495).
    const committedRow = rowById(cell.rowId)
    if (committedRow === undefined || !isNewAndComplete(cell.rowId, committedRow)) {
      discardIfClean(cell.rowId)
    }
    // A Tab move (left/right) stays in the same row and opens the next cell's
    // editor; auto-saving now would refetch and remount that editor away (#481),
    // so defer the save to row-leave. Every other commit auto-saves as before.
    // An Enter commit ('next') keeps the user in the row, so a save it triggers
    // may resume the edit session after a new row is re-keyed (#588).
    const staysInRowViaTab = direction === 'left' || direction === 'right'
    refreshHints(cell.rowId, !staysInRowViaTab, direction === 'next')

    // The post-commit move (all through the grid's setActive — the single
    // roving-tabindex writer). Enter (stay/down) on an incomplete row is guided to
    // the next required field; otherwise it follows the stay/down preference. Tab
    // walks to the next editable cell.
    const { rowId, colKey } = cell
    const advance = (): void => {
      if (direction === 'left' || direction === 'right') {
        moveAndEdit(direction, { rowId, colKey })

        return
      }
      // Enter ('next'): guide to the next required field on an incomplete row, else
      // fall back to the user's Enter (stay/down) preference. Click-select and the
      // plain stay/down directions keep their behaviour (no guide).
      const enter = direction === 'next'
      if (enter && moveToNextRequired(rowId, colKey)) {
        return
      }
      const effective = enter ? getEnterBehavior() : direction
      if (effective === 'down') {
        moveHandle?.move('down')
      } else if (effective === 'stay') {
        moveHandle?.focusActive()
      }
    }
    // A select/multiselect editor lives in a body-portal; Ark restores focus to its
    // (now-unmounting) trigger as it closes, which would steal focus to <body> and
    // lose the cell. Run the move AFTER that teardown so focus lands where we put it.
    const fromType = config.fieldFor(colKey)?.type
    if (fromType === 'select' || fromType === 'multiselect') {
      // Until the move has run, focus sits on <body> — the popup has closed and
      // nothing has taken its place. That is a hand-over, not the user leaving the
      // table, and reading it as one saves the row mid-walk (#771).
      pendingMoves += 1
      // Skip if the grid was torn down (route change) before the frame fires, so we
      // never drive focus into a stale/unmounted grid (moveHandle is nulled on dispose).
      requestAnimationFrame(() => {
        const alive = moveHandle !== null
        try {
          if (alive) {
            advance()
          }
        } finally {
          pendingMoves -= 1
        }
        // A move that opened nothing (the row's edge) leaves focus outside the
        // table for real; the check that was held back runs now. Not after the
        // grid was torn down: unmounting already saved what it held, and this
        // would save the same draft a second time.
        if (alive) {
          queueMicrotask(flushIfFocusLeftTable)
        }
      })
    } else {
      advance()
    }
  }

  // After a commit: recompute the row's invalid-field hints and, when the row is
  // complete (no invalid fields), auto-save it quietly. Saving no longer depends
  // on leaving the row. A no-op when the host provides no invalidFields.
  //
  // autoSave is suppressed for a Tab move that keeps editing the SAME row: saveRow
  // refetches, which remounts the rows and would unmount the editor Tab just opened
  // on the next cell (#481 — "lose inline-edit mode on Tab"). The row still saves
  // when focus leaves it (onTableFocusOut / row-leave) or on any non-Tab commit.
  function refreshHints(id: number, autoSave = true, resumeEdit = false): void {
    if (config.invalidFields === undefined) {
      return
    }
    const draft = drafts[id]
    const row = rowById(id)
    if (draft === undefined || row === undefined) {
      return
    }
    const invalid = config.invalidFields(draft, row)
    setFieldHints(id, invalid)
    if (autoSave && invalid.length === 0) {
      void flushRow(id, resumeEdit)
    }
  }

  function cancelCell(): void {
    const id = editCell()?.rowId
    seedChar = undefined
    setEditCell(null)
    // Cancelling the current cell leaves the draft untouched; if that draft only
    // ever held the seeded (unchanged) values, drop it so the row stays clean.
    if (id !== undefined) {
      discardIfClean(id)
    }
    moveHandle?.focusActive()
  }

  // Take over a row's pending draft (e.g. a modal opening on the same row):
  // returns a copy and drops the inline draft + open editor.
  function takeDraft(id: number): FormValues | undefined {
    const draft = drafts[id]
    if (draft === undefined) {
      return undefined
    }
    if (editCell()?.rowId === id) {
      setEditCell(null)
    }
    clearDraftState(id)

    return { ...draft }
  }

  // Discard a row's entire unsaved state and restore it to its underlying (DB)
  // values: drop the draft + field hints + any blocking row error, and close an
  // open editor on THIS row. overlayRow then falls back to the original row, so
  // every cell re-renders to its saved value reactively — no refetch (nothing
  // changed server-side). Unlike takeDraft (which hands the draft to a modal and
  // leaves rowErrors), this is the "throw away my edits" path. savingRows is left
  // untouched: never reset a row mid-save (the caller gates the UI on it).
  function resetRow(id: number): void {
    if (editCell()?.rowId === id) {
      setEditCell(null)
    }
    clearDraftState(id)
    setRowErrors(produce((store) => { delete store[id] }))
    // Forget the row as last-focused — a reset that REMOVES the row (a new row
    // dropped by the host) would otherwise leave a row-leave flush pointed at a
    // gone id (harmless via the rowById guard, but avoid the dangling reference).
    if (lastFocusedRowId === id) {
      lastFocusedRowId = null
    }
    seedChar = undefined
  }

  // A NEW row that persists mid-session is re-keyed: the temp-id row unmounts and
  // the saved entry renders as a fresh row, which ends the edit session and drops
  // keyboard focus to <body> (#588 — "leaves inline edit mode after save"). When
  // the save came from an in-row Enter commit and the user hasn't moved elsewhere
  // while it was in flight, continue the session on the persisted row: focus it
  // and open the resume column's (description) editor.
  function resumeEditAfterRekey(oldId: number, newId: number): void {
    const col = config.resumeColAfterCreate
    if (col === undefined || moveHandle === null) {
      return
    }
    // The resume INTENT was established when the save was triggered (an Enter
    // commit inside the row). Re-checking the focused row here would misfire:
    // unmounting the temp row makes the grid re-anchor its cursor to a neighbour
    // row, which is indistinguishable from a user move. So only a user who
    // meanwhile started EDITING another row, or took focus OUT of the grid to
    // another control (click-away mid-save), blocks the resume — focus on
    // <body> (or still inside the table / an editor popup) is reclaimed.
    const openCell = editCell()
    if (openCell !== null && openCell.rowId !== oldId) {
      return
    }
    const active = document.activeElement
    if (active !== null && active !== document.body && tableEl?.contains(active) !== true && !inEditorPopup(active)) {
      return
    }
    lastFocusedRowId = newId
    moveHandle.focusCell(newId, col)
    beginEdit(newId, col)
  }

  // A row that was never persisted and is not bookable yet cannot be saved: the
  // server rejects it (422) and the user is told a save failed while they are
  // still filling the row in. Half-filling one is the normal state of a new row —
  // every focus move into a select's popup used to post it — so mark what is
  // still missing and keep the draft instead. Returns true when it parked the row.
  function parkIncompleteNewRow(id: number, row: R, draft: FormValues): boolean {
    if (config.invalidFields === undefined || config.isNewRow?.(row) !== true) {
      return false
    }
    const missing = config.invalidFields(draft, row)
    if (missing.length === 0) {
      return false
    }
    setFieldHints(id, missing)
    resumePending.delete(id)

    return true
  }

  // What a successful save settles, in order: consume the resume intent, drop the
  // draft unless it changed since it was sent, tell the owner, and — for a new row
  // the server re-keyed — resume the edit on the persisted id.
  function settleSavedRow(id: number, persistedId: number | void, sentJson: string): void {
    // Consume the resume intent before clearDraftState drops it with the
    // draft; it may come from THIS call or from an earlier flush this save
    // superseded (see resumePending) — a successful save always consumes it.
    const resume = resumePending.delete(id)
    // Refetch has the saved values now, so dropping the draft shows no flash —
    // but only when nothing changed since (else the newer edits would be lost).
    if (drafts[id] !== undefined && JSON.stringify({ ...drafts[id] }) === sentJson) {
      clearDraftState(id)
    }
    config.onSaved?.(typeof persistedId === 'number' ? persistedId : id)
    if (resume && typeof persistedId === 'number' && persistedId !== id) {
      resumeEditAfterRekey(id, persistedId)
    }
  }

  async function flushRow(id: number, resumeEdit = false): Promise<void> {
    const draft = drafts[id]
    const row = rowById(id)
    if (resumeEdit && draft !== undefined) {
      resumePending.add(id)
    }
    if (draft === undefined || row === undefined || savingRows[id]) {
      return
    }
    // Nothing changed vs a fresh seed. For an EXISTING row that's a no-op — drop
    // the draft instead of re-POSTing an identical row. A complete NEW row is the
    // exception: its seed is its content, so it still needs persisting (#495).
    if (!rowDirty(id) && !isNewAndComplete(id, row)) {
      discardIfClean(id)
      resumePending.delete(id)

      return
    }
    if (parkIncompleteNewRow(id, row, draft)) {
      return
    }
    setSavingRows(id, true)
    setRowErrors(id, '')
    // Snapshot what we send: an edit committed WHILE this save is in flight (the
    // savingRows guard blocks a concurrent flush) lands in the live draft, so we
    // must not clear those newer edits on success — compare before dropping.
    const snapshot = { ...draft }
    const sentJson = JSON.stringify(snapshot)
    try {
      settleSavedRow(id, await config.saveRow(snapshot, row), sentJson)
    } catch (caught) {
      // Keep the draft so edits aren't lost, and surface the failure. Auto-save
      // fires only once a row is complete (no invalid fields), so a rejection
      // here is a genuine server error (overlap, inactive project) with no field
      // hint to explain it — staying silent would hide a real failure.
      // Cancel an intent THIS call carried: its Enter-save failed, so a later
      // unrelated flush that succeeds must not fire it and pull focus into this
      // row's description editor. An intent parked by a SWALLOWED Enter-flush
      // (savingRows guard) survives an unrelated save's failure on purpose —
      // the immediate follow-up flush consumes it (in-flight resume test).
      if (resumeEdit) {
        resumePending.delete(id)
      }
      setRowErrors(id, config.saveErrorMessage?.(caught) ?? m.app_load_error())
    } finally {
      setSavingRows(id, false)
    }
    // Edits arrived during the save (draft kept + changed) → persist the newer
    // state (recomputes hints; auto-saves again only if still complete).
    if (drafts[id] !== undefined && JSON.stringify({ ...drafts[id] }) !== sentJson) {
      refreshHints(id)
    }
  }

  // Row-leave detection: when focus moves to a cell in a different row, save the
  // row we left (if dirty). focusin alone is robust — an editor closing and the
  // grid re-focusing the next cell both surface here.
  function rowIdOf(node: EventTarget | null): number | null {
    const cell = node instanceof HTMLElement ? node.closest<HTMLElement>('td[data-row-id]') : null

    return cell ? Number(cell.getAttribute('data-row-id')) : null
  }

  // A ChipSelect editor (data-chipselect-popup) and the enhanced date editor's
  // calendar (data-date-popup) both body-portal their popup outside the table;
  // focus inside either must read as "still editing the row", not "left the table".
  const inEditorPopup = (node: EventTarget | null): boolean =>
    node instanceof HTMLElement && node.closest('[data-chipselect-popup], [data-date-popup]') !== null

  function onTableFocusIn(event: FocusEvent): void {
    if (inEditorPopup(event.target)) {
      return // focusing the portalled popup doesn't leave the current row
    }
    const id = rowIdOf(event.target)
    if (id === lastFocusedRowId) {
      return
    }
    if (lastFocusedRowId !== null) {
      void flushRow(lastFocusedRowId)
    }
    lastFocusedRowId = id
  }

  function flushIfFocusLeftTable(): void {
    if (pendingMoves > 0) {
      return // a select's post-commit move is still to run; focus is in transit
    }
    const active = document.activeElement
    if (tableEl === undefined || (active !== null && (tableEl.contains(active) || inEditorPopup(active)))) {
      return
    }
    if (lastFocusedRowId !== null) {
      void flushRow(lastFocusedRowId)
    }
  }

  // Deferred so an editor unmounting + the grid re-focusing the next cell (all
  // synchronous) doesn't read as "left the table".
  function onTableFocusOut(): void {
    queueMicrotask(flushIfFocusLeftTable)
  }

  // Unmount / navigation away must not silently drop a pending edit.
  onCleanup(() => {
    for (const key of Object.keys(drafts)) {
      const id = Number(key)
      const row = rowById(id)
      if (row !== undefined && !savingRows[id] && (rowDirty(id) || isNewAndComplete(id, row))) {
        // Best-effort flush on unmount; the component is gone, so swallow a
        // failure (nowhere to surface it) rather than leak an unhandled rejection.
        void config.saveRow({ ...drafts[id]! }, row).catch(() => { /* discarded */ })
      }
    }
  })

  return {
    editCell,
    drafts,
    savingRows,
    rowErrors,
    fieldHints,
    /** True when the row has a missing/invalid draft value for this column. */
    fieldInvalid: (id: number, colKey: string): boolean => (fieldHints[id]?.includes(colKey) ?? false),
    seedChar: (): string | undefined => seedChar,
    overlayRow,
    isEditing,
    isDirty,
    draftValue,
    beginEdit,
    onActivate,
    commitCell,
    cancelCell,
    takeDraft,
    resetRow,
    flushRow,
    // Set a sibling field on an existing draft (e.g. after a ticket→project map).
    setDraftField: (id: number, colKey: string, value: FormValues[string]): void => {
      if (drafts[id] !== undefined) {
        setDrafts(id, colKey, value)
      }
    },
    setMoveHandle: (handle: GridMoveHandle | null): void => { moveHandle = handle },
    setTableEl: (el: HTMLElement | undefined): void => { tableEl = el },
    onTableFocusIn,
    onTableFocusOut,
  }
}
