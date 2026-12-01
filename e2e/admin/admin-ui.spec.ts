/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { test, expect, Page } from '@playwright/test';
import {
  ADMIN_UI_PREFIX,
  deleteThrowawayCustomers,
  sweepStaleThrowawayCustomers,
  throwawayCustomerName,
} from '../helpers/admin-fixtures';
import { login, loginAs } from '../helpers/auth';
import { waitForGrid } from '../helpers/grid';
import { goToAdminPage } from '../helpers/navigation';

/**
 * E2E tests for the Administration area.
 *
 * Administration lives in the SolidJS UI
 * (frontend/src/pages/Admin.tsx + components/AdminCrudShell.tsx), served at
 * `/ui/admin` and gated on ROLE_ADMIN. One generic CRUD shell drives all eight
 * entities via per-entity descriptors; list responses are row-wrapped and
 * save/delete go out as JSON (#[MapRequestPayload]). The component itself is
 * unit-tested (Admin.test.tsx, incl. axe); these specs cover routing/gating
 * and a real create→edit→delete round-trip against the backend.
 */

const ADD = /^(Hinzufügen|Add)$/i;
const SAVE = /^(Speichern|Save)$/i;
// Row actions are named per row ("Bearbeiten: <name>", #1027).
const EDIT = /^(Bearbeiten|Edit): /i;
const DELETE = /^(Löschen|Delete): /i;

function row(page: Page, name: string) {
  return page.locator('table.admin-table tbody tr').filter({ hasText: name });
}

test.describe('Administration gating', () => {
  test('redirects a non-admin away from /ui/admin', async ({ page }) => {
    // `developer` is a plain user (no ROLE_ADMIN); the route guard sends them
    // back to the month view instead of letting the admin endpoints 403.
    await login(page);
    await page.goto('/ui/admin');
    await page.waitForURL(/\/ui\/month/, { timeout: 15000 });
    await expect(page.locator('section.admin-page')).toHaveCount(0);
  });

  test('does not show the Administration nav link to a non-admin', async ({ page }) => {
    await login(page);
    await waitForGrid(page);
    await expect(page.locator('a.main-nav-link[data-nav="admin"]')).toHaveCount(0);
  });
});

test('bulk subticket sync keeps a partial failure visible until a successful retry', async ({ page }, testInfo) => {
  await loginAs(page, 'myself');
  await page.goto('/ui/admin/projects');
  const sync = page.getByRole('button', { name: /^(Alle Subtickets synchronisieren|Sync all subtickets)$/i });
  await expect(sync).toBeVisible();
  await page.clock.install();
  let attempts = 0;
  await page.route('**/projects/syncsubtickets', async (route) => {
    expect(route.request().method()).toBe('POST');
    await route.fulfill({ json: { success: ++attempts === 2 } });
  });
  page.once('dialog', (dialog) => dialog.accept());

  await sync.click();
  const alert = page.getByRole('alert').filter({ hasText: /Einige Projekte konnten nicht synchronisiert werden|Some projects could not be synced/i });
  await expect(alert).toBeVisible({ timeout: 15000 });
  await page.clock.fastForward(4000);
  await expect(alert).toBeInViewport();
  await testInfo.attach('partial-sync-error', { body: await page.screenshot(), contentType: 'image/png' });

  const filter = page.getByRole('searchbox', { name: /Filter/i });
  await filter.fill('Lebkuchen');
  await expect(alert).toBeVisible();
  await filter.fill('');
  await page.getByRole('button', { name: ADD }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: /^(Abbrechen|Cancel)$/i }).click();
  await expect(alert).toBeVisible();

  page.once('dialog', (confirmation) => confirmation.dismiss());
  await sync.click();
  await expect(alert).toBeVisible();
  expect(attempts).toBe(1);

  page.once('dialog', (confirmation) => confirmation.accept());
  await sync.focus();
  await sync.press('Enter');
  const status = page.getByRole('status').filter({ hasText: /Subtickets für alle Projekte synchronisiert|Subtickets synced for all projects/i });
  await expect(status).toBeVisible({ timeout: 15000 });
  await expect(alert).toHaveCount(0);
  expect(attempts).toBe(2);
  await testInfo.attach('successful-retry', { body: await page.screenshot(), contentType: 'image/png' });
});

test.describe('Administration UI', () => {
  test.beforeEach(async ({ page }) => {
    // i.myself is type PL → ROLE_ADMIN.
    await login(page, 'i.myself', 'myself123');
    // Heal the shared db-e2e before touching the list — see the same call in
    // admin-inline-edit.spec.ts and helpers/admin-fixtures.ts.
    await sweepStaleThrowawayCustomers(page);
    await waitForGrid(page);
    await goToAdminPage(page);
  });

  test('shows the entity sub-nav and a list grid', async ({ page }) => {
    await expect(page.locator('nav.admin-subnav')).toBeVisible();
    await expect(page.locator('table.admin-table')).toBeVisible();
    // Customers is the default entity; its Name column header is present.
    await expect(page.locator('table.admin-table thead th').first()).toBeVisible();
  });

  test('switches the active entity via the sub-nav', async ({ page }) => {
    const usersButton = page.locator('button.admin-subnav-link').filter({ hasText: /^(Nutzer|Users)$/i }).first();
    await usersButton.click();
    await expect(usersButton).toHaveAttribute('aria-current', 'page');
    await expect(page.locator('table.admin-table')).toBeVisible();
  });

  test('creates, edits and deletes a customer', async ({ page }) => {
    const name = throwawayCustomerName(ADMIN_UI_PREFIX);

    // Deleting through the UI is this test's SUBJECT, so it stays a UI click. The
    // finally is the safety net: fail anywhere before that click — or on it — and
    // the row would otherwise outlive the test and poison the name-sorted customer
    // list for every later spec in the shard (#675).
    try {
      // Create. A customer must be global or have teams (server-enforced), so
      // mark it global to keep the fixture self-contained.
      await page.locator('.admin-crud-toolbar button.primary-button').filter({ hasText: ADD }).click();
      const form = page.locator('.modal form.stack-form');
      await expect(form).toBeVisible();
      await form.locator('.field input[type="text"]').first().fill(name);
      await form.getByRole('checkbox', { name: 'Global', exact: true }).check();
      await form.locator('button[type="submit"]').filter({ hasText: SAVE }).click();
      await expect(page.locator('.modal')).toHaveCount(0);
      await expect(row(page, name)).toHaveCount(1);

      // Edit (rename). The action buttons are icon-only, so match the accessible
      // name (aria-label), not visible text.
      const renamed = `${name}_Renamed`;
      await row(page, name).getByRole('button', { name: EDIT }).click();
      const editForm = page.locator('.modal form.stack-form');
      await expect(editForm).toBeVisible();
      const nameInput = editForm.locator('.field input[type="text"]').first();
      await nameInput.fill(renamed);
      await editForm.locator('button[type="submit"]').filter({ hasText: SAVE }).click();
      await expect(page.locator('.modal')).toHaveCount(0);
      await expect(row(page, renamed)).toHaveCount(1);

      // Delete (native confirm)
      page.once('dialog', (dialog) => dialog.accept());
      await row(page, renamed).getByRole('button', { name: DELETE }).click();
      await expect(row(page, renamed)).toHaveCount(0);
    } finally {
      // A no-op on the happy path (the UI delete already removed the row); the
      // prefix match covers `name` and `name_Renamed` alike.
      await deleteThrowawayCustomers(page, name);
    }
  });
});
