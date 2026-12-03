/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { A } from '@solidjs/router'
import { Show, type JSX } from 'solid-js'

import { formatUserDate } from '../lib/dateFormat'
import { dismissLegacyPasskeyNotice, legacyPasskeyNotice } from '../lib/legacyPasskeyNotice'
import { m } from '../paraglide/messages.js'

/**
 * Shown after a sign-in with a passkey of the legacy RP ID (an older host):
 * that passkey stops working once the old host is gone, so the user registers
 * a new one in Settings → Security and removes the old one. Hidden for the rest
 * of the login session once dismissed.
 *
 * Not a live region, like JiraAuthorizationNotice: one inserted already filled
 * is often not read. It sits first in #main-content, which takes the focus when
 * the notice is dismissed (this element disappears).
 */
export function LegacyPasskeyNotice(): JSX.Element {
  return (
    <Show when={legacyPasskeyNotice()}>
      {(notice) => (
        <div class="legacy-passkey-notice">
          <p>
            {notice().deadline === null
              ? m.legacy_passkey_notice({ host: notice().rpId })
              : m.legacy_passkey_notice_deadline({ host: notice().rpId, date: formatUserDate(notice().deadline ?? '') })}{' '}
            {m.legacy_passkey_notice_action_before()}
            <A href="/settings/security">{m.legacy_passkey_notice_link()}</A>
            {m.legacy_passkey_notice_action_after()}
          </p>
          <button type="button" class="link-button" onClick={() => {
              document.getElementById('main-content')?.focus({ preventScroll: true })
              void dismissLegacyPasskeyNotice().catch(() => undefined)
            }}>
            {m.legacy_passkey_notice_dismiss()}
          </button>
        </div>
      )}
    </Show>
  )
}
