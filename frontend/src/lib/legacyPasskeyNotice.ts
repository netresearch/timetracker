/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createSignal } from 'solid-js'

import { postJson } from '../api/client'
import type { LegacyPasskeyNoticeData } from '../config'

/**
 * The notice after a sign-in with a passkey of the legacy RP ID. The server
 * keeps it in the login session; the page load brings it in APP_CONFIG, and the
 * in-place re-login sets it from the passkey login's answer.
 */
const [notice, setNotice] = createSignal<LegacyPasskeyNoticeData | null>(
  typeof window === 'undefined' ? null : (window.APP_CONFIG?.legacyPasskeyNotice ?? null),
)

export { notice as legacyPasskeyNotice, setNotice as setLegacyPasskeyNotice }

/** Hide the notice for the rest of this login session. */
export async function dismissLegacyPasskeyNotice(): Promise<void> {
  setNotice(null)
  await postJson('/settings/security/passkeys/legacy-notice/dismiss', {})
}
