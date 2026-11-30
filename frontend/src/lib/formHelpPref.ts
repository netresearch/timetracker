/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Whether forms show their help texts inline. Off by default: each field then
// offers an ⓘ button that shows its own help. Client-side only, like the other
// display preferences, so it lives in localStorage. The key is not tied to one
// form, so other forms can follow the same switch later.

const STORAGE_KEY = 'tt-form-help'

export function getShowFormHelp(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1'
  } catch {
    // localStorage unavailable (private mode) — fall through to the default.
    return false
  }
}

export function setShowFormHelp(value: boolean): void {
  try {
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    // localStorage unavailable — the preference simply won't persist.
  }
}
