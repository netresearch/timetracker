/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, it, vi } from 'vitest'

import { adminEntities } from '../admin/entities'
import {
  columnPriority,
  columnSize,
  distributeWidths,
  FIT_COLUMNS_KEY,
  getFitColumns,
  minWidthPx,
  planColumns,
  setFitColumns,
  shouldAnnounce,
  type PlanColumn,
} from './adminColumnFit'

const total = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0)

describe('distributeWidths', () => {
  it('gives every column its maximum and the rest to the name column when there is room', () => {
    const widths = distributeWidths([40, 240, 52], [40, 300, 52], 600, 1)

    expect(widths).toEqual([40, 508, 52])
    expect(total(widths)).toBe(600)
  })

  it('fills towards the maxima smallest headroom first, never above a maximum', () => {
    // 100 px spare: the column 50 px short of its max is satisfied, the other gets the same share.
    const widths = distributeWidths([100, 100, 100], [100, 300, 150], 400, 0)

    expect(widths).toEqual([100, 150, 150])
  })

  it('truncates only when the table runs out of room: no column is below its maximum while there is spare width', () => {
    const maxs = [120, 200, 90]
    const roomy = distributeWidths([80, 150, 60], maxs, total(maxs), 1)

    expect(roomy).toEqual(maxs)
  })

  it('keeps every column at its minimum when the minima do not fit (the grid then scrolls)', () => {
    expect(distributeWidths([200, 200], [300, 300], 300, 0)).toEqual([200, 200])
  })

  it('lets headers go back to one line before the name column takes the rest', () => {
    // Stage 1 fills to the word-wrapped max, stage 2 to the one-line header, then the rest.
    expect(distributeWidths([50, 50], [50, 60], 300, 1, [80, 60])).toEqual([80, 220])
  })

  it('gives the rounding remainder to the name column so a roomy table fills its container exactly', () => {
    const widths = distributeWidths([10, 10, 10], [1000, 1000, 1000], 100, 0)

    expect(widths).toEqual([34, 33, 33])
    expect(total(widths)).toBe(100)
  })
})

describe('planColumns', () => {
  const col = (key: string, min: number, priority: number, flex = false): PlanColumn => ({ key, min, max: min * 2, full: min * 2, priority, flex })
  const columns: PlanColumn[] = [
    col('__select', 40, 1),
    col('name', 240, 1, true),
    col('global', 60, 5),
    col('lead', 140, 3),
    col('synced', 100, 9),
    col('subtickets', 120, 8),
    col('last', 100, 5),
    col('__actions', 200, 1),
  ]

  it('hides whole priority levels, highest number first, until the minima fit', () => {
    // Minima sum to 1000; dropping 9 and 8 leaves 780; level 5 (two columns) goes next.
    const plan = planColumns(columns, 700, true)

    expect(plan.hidden).toEqual(['global', 'synced', 'subtickets', 'last'])
    expect(Object.keys(plan.widths)).toEqual(['__select', 'name', 'lead', '__actions'])
    expect(plan.tableWidth).toBe(700)
  })

  it('stops hiding as soon as the minima fit', () => {
    expect(planColumns(columns, 790, true).hidden).toEqual(['synced', 'subtickets'])
  })

  it('never hides priority 1, even when the grid still does not fit', () => {
    const plan = planColumns(columns, 300, true)

    expect(plan.hidden).toEqual(['global', 'lead', 'synced', 'subtickets', 'last'])
    expect(plan.tableWidth).toBe(480) // 40 + 240 + 200: wider than 300, so it scrolls
  })

  it('hides nothing with the setting off', () => {
    const plan = planColumns(columns, 700, false)

    expect(plan.hidden).toEqual([])
    expect(plan.tableWidth).toBe(1000)
  })

  it('decides what to hide from the uncapped class minimum, so narrower page content does not change the hidden set', () => {
    // A flag column whose dots are narrower than its 68 px class minimum.
    const narrow = (key: string, min: number, priority: number): PlanColumn => ({ key, min, hideMin: 68, max: min, full: min, priority, flex: false })
    const base: PlanColumn[] = [col('name', 240, 1, true), narrow('a', 30, 2), narrow('b', 30, 3)]

    // Capped minima (300) would fit into 320 and hide nothing; the class minima (376) do not.
    expect(planColumns(base, 320, true).hidden).toEqual(['b'])
  })

  it('gives the rest to the first VISIBLE flex column', () => {
    const exact = (key: string, width: number, priority: number, flex: boolean): PlanColumn => ({ key, min: width, max: width, full: width, priority, flex })
    // 250 px of minima in 200 px: the first text column (priority 5) goes.
    const plan = planColumns([exact('hidden-text', 100, 5, true), exact('name', 100, 1, true), exact('x', 50, 1, false)], 200, true)

    expect(plan.hidden).toEqual(['hidden-text'])
    expect(plan.widths.name).toBe(150)
    expect(plan.tableWidth).toBe(200)
  })

  it('hides nothing when everything fits', () => {
    expect(planColumns(columns, 2500, true).hidden).toEqual([])
  })
})

describe('minWidthPx', () => {
  it('turns the size class into px at the root font size, capped at the measured maximum', () => {
    expect(minWidthPx('text', 900, 16)).toBe(240) // 15rem
    expect(minWidthPx('flag', 900, 16)).toBe(68) // 4.25rem
    expect(minWidthPx('flag', 52, 16)).toBe(52) // a dot needs less than its class minimum
    expect(minWidthPx('date', 900, 20)).toBe(130) // follows a larger text size
  })

  it('keeps selection and actions columns at exactly their content', () => {
    expect(minWidthPx(null, 201, 16)).toBe(201)
  })
})

describe('shouldAnnounce', () => {
  it('stays silent on the first layout and on data changes', () => {
    expect(shouldAnnounce(null, ['a'], 'resize')).toBe(false)
    expect(shouldAnnounce([], ['a'], 'data')).toBe(false)
  })

  it('announces a changed set after a toggle or a resize, and only then', () => {
    expect(shouldAnnounce([], ['a'], 'toggle')).toBe(true)
    expect(shouldAnnounce(['a', 'b'], ['a'], 'resize')).toBe(true)
    expect(shouldAnnounce(['a'], ['a'], 'resize')).toBe(false)
  })
})

describe('fit columns preference', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    setFitColumns(true) // also clears a session-only override
    window.localStorage.clear()
  })

  it('keeps the choice for the session when it cannot be stored', () => {
    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError')
    })

    setFitColumns(false)

    expect(window.localStorage.getItem(FIT_COLUMNS_KEY)).toBeNull()
    expect(getFitColumns()).toBe(false)
  })

  it('defaults to on without storing anything', () => {
    expect(getFitColumns()).toBe(true)
    expect(window.localStorage.getItem(FIT_COLUMNS_KEY)).toBeNull()
  })

  it('stores only "off" and removes the key when switched back on', () => {
    setFitColumns(false)
    expect(window.localStorage.getItem(FIT_COLUMNS_KEY)).toBe('off')
    expect(getFitColumns()).toBe(false)

    setFitColumns(true)
    expect(window.localStorage.getItem(FIT_COLUMNS_KEY)).toBeNull()
    expect(getFitColumns()).toBe(true)
  })
})

describe('admin entity column annotations', () => {
  const entities = adminEntities()

  it.each(entities.map((entity) => [entity.key, entity] as const))('%s: every column declares a size class and a priority', (_key, entity) => {
    for (const col of entity.columns) {
      expect(col.size, `${entity.key}.${col.key} size`).toBeDefined()
      expect(col.priority, `${entity.key}.${col.key} priority`).toBeGreaterThanOrEqual(1)
    }
  })

  it.each(entities.map((entity) => [entity.key, entity] as const))('%s: the first column (the row name) is never hidden', (_key, entity) => {
    expect(columnPriority(entity.columns[0]!)).toBe(1)
  })

  it('hides the project columns in the order the design states', () => {
    const projects = entities.find((entity) => entity.key === 'projects')!
    const levels = [...new Set(projects.columns.map(columnPriority).filter((priority) => priority > 1))].sort((a, b) => b - a)
    const order = levels.map((level) => projects.columns.filter((col) => columnPriority(col) === level).map((col) => col.key))

    expect(order).toEqual([
      ['subticketsSyncedAt'],
      ['subtickets'],
      ['billing'],
      ['technical_lead'],
      ['global', 'last_activity'],
      ['ticket_system'],
      ['project_lead'],
    ])
    // Name, customer, ticket prefix and active stay.
    expect(projects.columns.filter((col) => columnPriority(col) === 1).map((col) => col.key)).toEqual(['name', 'customer', 'jiraId', 'active'])
  })

  it('derives a size class for an unannotated column from how it renders', () => {
    expect(columnSize({ boolean: true })).toBe('flag')
    expect(columnSize({ align: 'right' })).toBe('num')
    expect(columnSize({})).toBe('text')
  })
})
