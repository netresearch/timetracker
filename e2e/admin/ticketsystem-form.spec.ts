/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomInt } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';

import { loginAs } from '../helpers/auth';

/**
 * The ticket-system dialog (#1025) shows the fields the chosen type and
 * deployment type use. These specs create a Jira Server and a Jira Cloud
 * system through the real dialog and check what the backend stored; the field
 * matrix itself is unit-tested (frontend/src/admin/ticketSystemForm.test.ts).
 * The test env renders German, so labels are matched in both languages.
 */

// ticket_systems.name is varchar(31).
const PREFIX = 'E2ETS';
const ADD = /^(Hinzufügen|Add)$/i;
const SAVE = /^(Speichern|Save)$/i;
const PEM = '-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----';

interface TicketSystemRow {
  ticketSystem: Record<string, unknown> & { id: number; name: string };
}

const uniqueName = (kind: string): string => `${PREFIX}_${kind}_${Date.now().toString(36)}${randomInt(46_656).toString(36)}`;

async function storedSystem(page: Page, name: string): Promise<TicketSystemRow['ticketSystem'] | undefined> {
  const response = await page.request.get('/getTicketSystems');
  expect(response.ok()).toBe(true);
  const rows = (await response.json()) as TicketSystemRow[];

  return rows.map((row) => row.ticketSystem).find((system) => system.name === name);
}

/** Over the API, so a test that died with the dialog open still cleans up. */
async function deleteSystem(page: Page, name: string): Promise<void> {
  const system = await storedSystem(page, name).catch(() => undefined);
  if (system !== undefined) {
    await page.request.post('/ticketsystem/delete', { data: { id: system.id } }).catch(() => undefined);
  }
}

async function openAddDialog(page: Page) {
  await page.goto('/ui/admin/ticketsystems');
  await page.waitForSelector('table.admin-table', { timeout: 15000 });
  await page.locator('.admin-crud-toolbar').getByRole('button', { name: ADD }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('textbox', { name: /^Name/ })).toBeVisible();

  return dialog;
}

test.describe('Ticket system dialog', () => {
  test.beforeEach(async ({ page }) => {
    // i.myself is type PL → ROLE_ADMIN (password overridable via E2E_MYSELF_PASSWORD).
    await loginAs(page, 'myself');
  });

  test('creates a Jira Server / Data Center system with consumer key and PEM', async ({ page }) => {
    const name = uniqueName('Server');
    try {
      const dialog = await openAddDialog(page);

      // Server is the default; only its credentials are offered.
      await expect(dialog.getByRole('textbox', { name: /OAuth Consumer-Key|OAuth consumer key/ })).toBeVisible();
      await expect(dialog.getByLabel(/^OAuth[- ]2\.0[- ]Client[- ]ID/i)).toHaveCount(0);
      await expect(dialog.getByRole('textbox', { name: /^Login/ })).toHaveCount(0);

      await dialog.getByRole('textbox', { name: /^Name/ }).fill(name);
      await dialog.getByRole('textbox', { name: /^URL/ }).fill('https://jira.example.com');
      await dialog.getByRole('textbox', { name: /OAuth Consumer-Key|OAuth consumer key/ }).fill('timetracker-e2e');
      await dialog.getByRole('textbox', { name: /Private Key \(PEM\)|Private key \(PEM\)/ }).fill(PEM);
      await dialog.getByRole('button', { name: SAVE }).click();

      await expect(dialog).toBeHidden({ timeout: 15000 });
      await expect(page.locator('table.admin-table tbody tr').filter({ hasText: name })).toBeVisible({ timeout: 15000 });
      const stored = await storedSystem(page, name);
      expect(stored).toMatchObject({ type: 'JIRA', deploymentType: 'SERVER', url: 'https://jira.example.com' });
      // The list never ships secrets back.
      expect(stored).not.toHaveProperty('oauthConsumerSecret');
      expect(stored).not.toHaveProperty('oauthConsumerKey');
    } finally {
      await deleteSystem(page, name);
    }
  });

  test('creates a Jira Cloud system with OAuth 2.0 client credentials', async ({ page }) => {
    const name = uniqueName('Cloud');
    try {
      const dialog = await openAddDialog(page);

      await dialog.getByRole('combobox', { name: /Deployment/ }).selectOption('CLOUD');

      // The Server credentials go, the Cloud ones and the callback URL appear.
      await expect(dialog.getByRole('textbox', { name: /OAuth Consumer-Key|OAuth consumer key/ })).toHaveCount(0);
      const callback = dialog.getByRole('textbox', { name: /Callback/ });
      await expect(callback).toHaveValue(new URL('/jiraoauthcallback', page.url()).toString());
      const secret = dialog.getByLabel(/^OAuth[- ]2\.0[- ]Client[- ]Secret/i);
      await expect(secret).toHaveAttribute('type', 'password');

      await dialog.getByRole('textbox', { name: /^Name/ }).fill(name);
      await dialog.getByRole('textbox', { name: /^URL/ }).fill('https://example.atlassian.net');
      await dialog.getByLabel(/^OAuth[- ]2\.0[- ]Client[- ]ID/i).fill('e2e-client-id');
      await secret.fill('e2e-client-secret');
      await dialog.getByRole('button', { name: SAVE }).click();

      await expect(dialog).toBeHidden({ timeout: 15000 });
      await expect(page.locator('table.admin-table tbody tr').filter({ hasText: name })).toBeVisible({ timeout: 15000 });
      expect(await storedSystem(page, name)).toMatchObject({ type: 'JIRA', deploymentType: 'CLOUD', oauth2ClientId: 'e2e-client-id' });
    } finally {
      await deleteSystem(page, name);
    }
  });

  test('keeps a Server key typed before a switch to Cloud on screen until it is discarded', async ({ page }) => {
    const dialog = await openAddDialog(page);
    const key = dialog.getByRole('textbox', { name: /OAuth Consumer-Key|OAuth consumer key/ });

    await key.fill('typed-for-server');
    await dialog.getByRole('combobox', { name: /Deployment/ }).selectOption('CLOUD');

    // It would be saved, so it stays, marked as unused, with a way back.
    await expect(key).toBeVisible();
    await expect(key).toHaveAccessibleDescription(/nicht genutzt|Not used/);
    await dialog.getByRole('button', { name: /OAuth Consumer-Key verwerfen|Discard the change to OAuth consumer key/ }).click();

    await expect(key).toHaveCount(0);
    const type = dialog.getByRole('combobox', { name: /^(Typ|Type)/ });
    await expect(type).toBeFocused();
    await page.waitForLoadState('networkidle');
    await expect(type).toBeFocused();
  });

  test('blocks the save of an incomplete Jira system and names the missing fields', async ({ page }) => {
    const dialog = await openAddDialog(page);
    let saves = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/ticketsystem/save')) {
        saves += 1;
      }
    });

    await dialog.getByRole('textbox', { name: /^Name/ }).fill(uniqueName('Incomplete'));
    await dialog.getByRole('button', { name: SAVE }).click();

    const url = dialog.getByRole('textbox', { name: /^URL/ });
    await expect(url).toHaveAttribute('aria-invalid', 'true');
    await expect(url).toBeFocused();
    await expect(dialog.getByRole('alert')).toContainText('3');
    await page.waitForLoadState('networkidle');
    // Again once the network is idle: a later render must not take focus away.
    await expect(url).toBeFocused();
    expect(saves).toBe(0);
  });
});
