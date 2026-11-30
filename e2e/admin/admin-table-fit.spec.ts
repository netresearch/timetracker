/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomInt } from 'node:crypto';

import { test, expect, type Locator, type Page } from '@playwright/test';

import { login, TEST_USERS } from '../helpers/auth';

/**
 * #1027: the admin project list must not need horizontal scrolling to reach a
 * row's edit button. Covers the shared admin grid (AdminCrudShell): fitted
 * column widths, the sticky actions column, the sticky header inside the
 * bounded scroll area, and the "fit columns to width" toggle (keyboard,
 * persisted per browser). Runs in a real browser — none of this is visible to
 * jsdom.
 *
 * The seed has 6 short active projects, which neither overflow nor scroll, so
 * the spec creates a throwaway customer with 24 long-valued projects (lengths
 * within the DB limits) and deletes them again in afterAll.
 */

const PREFIX = 'E2EFit';
const EDIT = /^(Bearbeiten|Edit): /i;
const FIT = /^(Spalten an Breite anpassen|Fit columns to width)$/i;
const HIDDEN_STATUS = /^(Ausgeblendete Spalten|Hidden columns): \d+$/i;
const SHOW_ALL = /^(Alle Spalten einblenden|Show all columns)$/i;
const ALL_VISIBLE = /^(Alle Spalten sichtbar|All columns visible)$/i;
const FIT_KEY = 'timetracker-admin-fit-columns';

const WIDTHS = [
  { width: 1280, height: 800 },
  { width: 1500, height: 900 },
  { width: 1920, height: 1080 },
];

test.describe.configure({ mode: 'serial' });

let customerId = 0;
const projectIds: number[] = [];
const stamp = `${Date.now()}_${randomInt(1_000_000)}`;

async function adminLogin(page: Page): Promise<void> {
  // i.myself is type PL → ROLE_ADMIN; the password honours E2E_MYSELF_PASSWORD.
  await login(page, TEST_USERS.myself.username, TEST_USERS.myself.password);
}

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage();
  try {
    await adminLogin(page);
    // Global, because a non-global customer needs a team (CustomerTeamsRequired),
    // and a team would put the projects into its members' worklog. "Zz" sorts it
    // last in the name-sorted customer lists other specs read in parallel.
    const customerName = `Zz ${PREFIX}_${stamp}_Kunde mit einem recht langen Namen GmbH & Co. KG`;
    const saved = await page.request.post('/customer/save', { data: { id: 0, name: customerName, active: true, global: true, teams: [] } });
    expect(saved.ok(), `customer save: ${saved.status()} ${await saved.text()}`).toBe(true);
    const customers = (await (await page.request.get('/getAllCustomers')).json()) as { customer: { id: number; name: string } }[];
    customerId = customers.find((row) => row.customer.name === customerName)?.customer.id ?? 0;
    expect(customerId).toBeGreaterThan(0);

    for (let index = 0; index < 24; index += 1) {
      const response = await page.request.post('/project/save', {
        data: {
          id: 0,
          name: `${PREFIX}_${stamp}_${String(index).padStart(2, '0')} Relaunch des Kundenportals mit Schnittstelle zum Warenwirtschaftssystem`,
          customer: customerId,
          // A new prefix must be ^[A-Z]+$ (ValidProjectJiraPrefixValidator); long, to need truncation.
          jiraId: 'ALPHABRAVOCHARLIEDELTAECHOFOXTROTGOLFHOTEL',
          active: true,
          // Not global: a global project would show up in other workers' worklogs.
          global: false,
          billing: index % 3,
          project_lead: 2,
          technical_lead: 3,
        },
      });
      expect(response.ok(), `project save ${index}: ${response.status()} ${await response.text()}`).toBe(true);
      const body = (await response.json()) as unknown[];
      projectIds.push(Number(body[0]));
    }
  } finally {
    await page.close();
  }
});

test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  try {
    await adminLogin(page);
    for (const id of projectIds) {
      const response = await page.request.post('/project/delete', { data: { id } });
      if (!response.ok()) {
        console.error(`[e2e cleanup] project ${id} not deleted: ${response.status()}`);
      }
    }
    if (customerId > 0) {
      const response = await page.request.post('/customer/delete', { data: { id: customerId } });
      if (!response.ok()) {
        console.error(`[e2e cleanup] customer ${customerId} not deleted: ${response.status()}`);
      }
    }
  } finally {
    await page.close();
  }
});

async function openProjects(page: Page): Promise<{ scroller: Locator; table: Locator }> {
  await page.goto('/ui/admin/projects');
  const table = page.locator('table.admin-table');
  await expect(table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_00` })).toBeVisible({ timeout: 15000 });
  // The sizing runs in the next animation frame after the rows (and the option
  // labels) render: wait until the header carries widths.
  await expect.poll(async () => table.evaluate((el) => (el as HTMLTableElement).style.inlineSize)).not.toBe('');
  return { scroller: page.locator('.admin-crud .table-scroll'), table };
}

/** Every visible project row's edit button, checked without any horizontal scroll. */
async function expectEveryEditButtonReachable(page: Page, scroller: Locator): Promise<number> {
  const result = await scroller.evaluate((el, editPattern) => {
    const pattern = new RegExp(editPattern, 'i');
    const scrollerRect = () => el.getBoundingClientRect();
    const buttons = Array.from(el.querySelectorAll<HTMLButtonElement>('tbody tr td.admin-row-actions button'))
      .filter((button) => pattern.test(button.getAttribute('aria-label') ?? ''));
    const failures: string[] = [];
    for (const button of buttons) {
      // Bring the row into view vertically only.
      const row = button.closest('tr')!;
      el.scrollTop = Math.max(0, row.offsetTop - el.clientHeight / 2);
      const rect = button.getBoundingClientRect();
      const box = scrollerRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const inside = rect.left >= box.left && rect.right <= box.right && x < window.innerWidth && y < window.innerHeight;
      const hit = document.elementFromPoint(x, y);
      if (el.scrollLeft !== 0 || !inside || hit === null || !button.contains(hit)) {
        failures.push(`${button.getAttribute('aria-label')}: scrollLeft=${el.scrollLeft} inside=${inside} hit=${hit?.tagName ?? 'null'}`);
      }
    }
    el.scrollTop = 0;
    return { count: buttons.length, failures };
  }, EDIT.source);
  expect(result.failures).toEqual([]);
  return result.count;
}

for (const viewport of WIDTHS) {
  test(`every project edit button is clickable without horizontal scroll at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await adminLogin(page);
    const { scroller } = await openProjects(page);

    const count = await expectEveryEditButtonReachable(page, scroller);
    // Floor: the throwaway rows are there (24) plus the seeded active projects.
    expect(count).toBeGreaterThanOrEqual(24);

    // And one real click opens the edit dialog for the right project.
    const target = page.getByRole('button', { name: new RegExp(`^(Bearbeiten|Edit): ${PREFIX}_${stamp}_05`) });
    await target.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByRole('dialog').locator('input[type="text"]').first()).toHaveValue(new RegExp(`^${PREFIX}_${stamp}_05`));
    await page.keyboard.press('Escape');
  });
}

test('the edit buttons stay reachable at 1280px with "fit columns to width" off (sticky actions)', async ({ page }) => {
  await page.setViewportSize(WIDTHS[0]!);
  await adminLogin(page);
  await page.evaluate((key) => localStorage.setItem(key, 'off'), FIT_KEY);
  const { scroller } = await openProjects(page);

  // Floor: with nothing hidden the grid really is wider than its scroller.
  const overflow = await scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(overflow).toBeGreaterThan(0);
  expect(await expectEveryEditButtonReachable(page, scroller)).toBeGreaterThanOrEqual(24);
});

test('the header row stays at the top of the grid after scrolling', async ({ page }) => {
  await page.setViewportSize(WIDTHS[1]!);
  await adminLogin(page);
  const { scroller, table } = await openProjects(page);

  const scrollable = await scroller.evaluate((el) => el.scrollHeight - el.clientHeight);
  expect(scrollable).toBeGreaterThan(200); // floor: the grid scrolls inside its own area

  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await expect.poll(async () => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(200);
  const header = table.locator('thead th').nth(1);
  const position = await header.evaluate((th) => {
    const scrollerEl = th.closest('.table-scroll')!;
    const thRect = th.getBoundingClientRect();
    const box = scrollerEl.getBoundingClientRect();
    const hit = document.elementFromPoint(thRect.left + thRect.width / 2, thRect.top + thRect.height / 2);
    return { offset: thRect.top - box.top, hitsHeader: hit !== null && th.contains(hit) };
  });
  expect(position.offset).toBeGreaterThanOrEqual(0);
  expect(position.offset).toBeLessThan(3); // the 1px frame
  expect(position.hitsHeader).toBe(true);
});

test('"fit columns to width" works by keyboard and persists per browser', async ({ page }) => {
  await page.setViewportSize(WIDTHS[0]!);
  await adminLogin(page);
  await page.evaluate((key) => localStorage.removeItem(key), FIT_KEY);
  const { table } = await openProjects(page);
  const checkbox = page.getByRole('checkbox', { name: FIT });
  const status = page.getByRole('button', { name: HIDDEN_STATUS });
  const live = page.locator('.admin-fit [role="status"]');

  // Default on: columns are hidden at 1280px, and nothing was announced on load.
  await expect(checkbox).toBeChecked();
  await expect(status).toBeVisible();
  expect(await table.locator('thead th[data-col-hidden]').count()).toBeGreaterThan(0);
  await expect(live).toHaveText('');

  // Reach the toggle from the filter field with Tab, switch it off with Space.
  await page.locator('.admin-filter').focus();
  for (let step = 0; step < 4 && !(await checkbox.evaluate((el) => el === document.activeElement)); step += 1) {
    await page.keyboard.press('Tab');
  }
  await expect(checkbox).toBeFocused();
  await page.keyboard.press('Space');
  await expect(checkbox).not.toBeChecked();
  await expect(live).toHaveText(ALL_VISIBLE);
  await expect(status).toHaveCount(0);
  expect(await table.locator('thead th[data-col-hidden]').count()).toBe(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), FIT_KEY)).toBe('off');

  // Persisted: still off after a reload.
  await page.reload();
  await expect(table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_00` })).toBeVisible({ timeout: 15000 });
  await expect(checkbox).not.toBeChecked();
  expect(await table.locator('thead th[data-col-hidden]').count()).toBe(0);

  // Back on by keyboard: the stored key is removed and the hidden set announced.
  await checkbox.focus();
  await page.keyboard.press('Space');
  await expect(checkbox).toBeChecked();
  await expect(live).toHaveText(HIDDEN_STATUS_ANNOUNCEMENT);
  expect(await page.evaluate((key) => localStorage.getItem(key), FIT_KEY)).toBeNull();

  // The disclosure: Enter opens it with focus on "show all", Escape closes it
  // and returns focus; "show all" switches the setting off again.
  await page.keyboard.press('Tab');
  await expect(status).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(status).toHaveAttribute('aria-expanded', 'true');
  const showAll = page.getByRole('button', { name: SHOW_ALL });
  await expect(showAll).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(status).toHaveAttribute('aria-expanded', 'false');
  await expect(status).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(showAll).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(checkbox).not.toBeChecked();
  await expect(checkbox).toBeFocused();
  expect(await page.evaluate((key) => localStorage.getItem(key), FIT_KEY)).toBe('off');
});

test('a truncated cell shows its full value on hover and keyboard focus; Escape hides it', async ({ page }) => {
  await page.setViewportSize(WIDTHS[1]!);
  await adminLogin(page);
  const { table } = await openProjects(page);
  const cell = table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_03` }).locator('td[data-col-key="name"]');
  const tip = page.locator('.cell-full-tip');
  const full = new RegExp(`^${PREFIX}_${stamp}_03 Relaunch des Kundenportals mit Schnittstelle zum Warenwirtschaftssystem$`);

  // Floor: the name really is cut off.
  expect(await cell.evaluate((td) => td.scrollWidth > td.clientWidth)).toBe(true);

  await cell.hover();
  await expect(tip).toHaveText(full);
  // The pointer can move onto the tip without it closing (WCAG 1.4.13).
  const box = (await tip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 5 });
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  // Dismissed stays dismissed while the pointer is still in that cell (1.4.13):
  // hover it again, Escape, then move inside the cell.
  const cellBox = (await cell.boundingBox())!;
  await page.mouse.move(cellBox.x + 20, cellBox.y + cellBox.height / 2, { steps: 3 });
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await page.mouse.move(cellBox.x + 40, cellBox.y + cellBox.height / 2, { steps: 3 });
  await page.mouse.move(cellBox.x + 60, cellBox.y + cellBox.height / 2, { steps: 3 });
  await expect(tip).toHaveCount(0);

  // Keyboard: a cell that takes focus shows it too.
  await page.mouse.move(0, 0);
  await cell.focus();
  await expect(tip).toHaveText(full);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
});

test('the tooltip does not block the row below it', async ({ page }) => {
  await page.setViewportSize(WIDTHS[1]!);
  await adminLogin(page);
  const { table } = await openProjects(page);
  const upper = table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_03` }).locator('td[data-col-key="name"]');
  const lowerRow = table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_04` });
  const lower = lowerRow.locator('td[data-col-key="name"]');
  const tip = page.locator('.cell-full-tip');

  await upper.hover();
  await expect(tip).toBeVisible();
  // Floor: the tip really lies over the cell below; pick a point inside both.
  const tipBox = (await tip.boundingBox())!;
  const lowerBox = (await lower.boundingBox())!;
  const x = lowerBox.x + Math.min(lowerBox.width, tipBox.width) / 2;
  const y = Math.max(lowerBox.y, tipBox.y) + 4;
  expect(y).toBeLessThan(Math.min(lowerBox.y + lowerBox.height, tipBox.y + tipBox.height));
  expect(x).toBeGreaterThan(tipBox.x);

  await page.mouse.move(x, y, { steps: 3 });
  await expect(tip).toBeVisible(); // still hoverable
  await page.mouse.dblclick(x, y);
  await expect(lowerRow.locator('td[data-inline-editing]')).toHaveAttribute('data-col-key', 'name');
  await page.keyboard.press('Escape');
});

test('Tab in an inline editor steps over a hidden column', async ({ page }) => {
  await page.setViewportSize(WIDTHS[0]!);
  await adminLogin(page);
  await page.evaluate((key) => localStorage.removeItem(key), FIT_KEY);
  const { table } = await openProjects(page);
  const row = table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_07` });

  // Floor: at 1280 px "Global" is hidden, and it sits between "Aktiv" and "Projekt-Leitung".
  await expect(table.locator('thead th[data-col-key="global"]')).toHaveAttribute('data-col-hidden', '');
  await expect(table.locator('thead th[data-col-key="project_lead"]')).not.toHaveAttribute('data-col-hidden', '');

  const active = row.locator('td[data-col-key="active"]');
  await active.focus();
  await page.keyboard.press('Enter');
  await expect(row.locator('td[data-inline-editing]')).toHaveAttribute('data-col-key', 'active');
  await page.keyboard.press('Tab');
  await expect(row.locator('td[data-inline-editing]')).toHaveAttribute('data-col-key', 'project_lead');
  await page.waitForLoadState('networkidle');
  await expect(row.locator('td[data-inline-editing]')).toHaveAttribute('data-col-key', 'project_lead');
  await page.keyboard.press('Escape');
});

test('a resize while an inline editor is open is announced once the editor closes', async ({ page }) => {
  await page.setViewportSize(WIDTHS[1]!);
  await adminLogin(page);
  await page.evaluate((key) => localStorage.removeItem(key), FIT_KEY);
  const { table } = await openProjects(page);
  const live = page.locator('.admin-fit [role="status"]');
  const hiddenCount = () => table.locator('thead th[data-col-hidden]').count();
  const before = await hiddenCount();

  const name = table.locator('tbody tr', { hasText: `${PREFIX}_${stamp}_09` }).locator('td[data-col-key="name"]');
  await name.focus();
  await page.keyboard.press('Enter');
  const editing = table.locator('td[data-inline-editing]');
  await expect(editing).toHaveCount(1);
  // The editor must still be the open one after any refetch settles.
  await page.waitForLoadState('networkidle');
  await expect(editing).toHaveCount(1);
  await expect(editing).toHaveAttribute('data-col-key', 'name');

  await page.setViewportSize(WIDTHS[0]!);
  // Nothing is re-planned while the editor is open.
  expect(await hiddenCount()).toBe(before);
  await page.keyboard.press('Escape');

  await expect.poll(hiddenCount).toBeGreaterThan(before);
  await expect(live).toHaveText(HIDDEN_STATUS_ANNOUNCEMENT);
});

// "Ausgeblendete Spalten (6): Global, …" — the count, then the hidden labels.
const HIDDEN_STATUS_ANNOUNCEMENT = /^(Ausgeblendete Spalten|Hidden columns) \(\d+\): .+/i;
