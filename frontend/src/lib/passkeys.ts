/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { startAuthentication, startRegistration, WebAuthnAbortService } from '@simplewebauthn/browser'
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser'

import { getJson, postJson } from '../api/client'
import type { LegacyPasskeyNoticeData } from '../config'
import { m } from '../paraglide/messages.js'
import { setLegacyPasskeyNotice } from './legacyPasskeyNotice'

/** One of the current user's registered passkeys (from the list endpoint). */
export interface Passkey {
  id: number
  fingerprint: string
  transports: string[]
  /** The relying party ID (host) the passkey belongs to. */
  rpId: string
  /** Whether that is the legacy RP ID of an older host. */
  legacy: boolean
}

/** Whether this browser can do WebAuthn at all (hide the passkey UI otherwise). */
export { browserSupportsWebAuthn as passkeysSupported } from '@simplewebauthn/browser'

/**
 * Register a passkey for the logged-in user: fetch creation options, run the
 * browser attestation ceremony, post the result. The server persists the
 * credential and returns {success:true}. Throws (incl. the user cancelling the
 * native prompt) — callers surface the message.
 */
export async function registerPasskey(): Promise<void> {
  const optionsJSON = await postJson<PublicKeyCredentialCreationOptionsJSON>('/settings/security/passkeys/options', {})
  const attestation = await startRegistration({ optionsJSON })
  // The attestation is the standard PublicKeyCredential JSON the ceremony
  // controller deserializes; cast past postJson's Record signature.
  await postJson('/settings/security/passkeys', attestation as unknown as Record<string, unknown>)
}

/** Whether the browser can surface passkeys inline via autofill (Conditional UI). */
export { browserSupportsWebAuthnAutofill as passkeyAutofillSupported } from '@simplewebauthn/browser'

function abortedError(): DOMException {
  return new DOMException('Passkey ceremony aborted.', 'AbortError')
}

/**
 * Discoverable ("usernameless") passkey login. `useBrowserAutofill` picks the
 * mediation: false = an immediate native modal (the explicit button); true =
 * Conditional UI, which resolves only once the user selects a passkey from the
 * username field's autofill. Both post the assertion to /login/passkey and
 * resolve to the redirect target.
 *
 * `signal` closes the SPA race the background (autofill) caller has: the phase
 * can switch or the form unmount DURING the /login/options fetch, before any
 * WebAuthn ceremony exists for cancelPasskeyCeremony() to abort. Checking it
 * around that await stops startAuthentication from firing a stray prompt after
 * the caller has moved on.
 */
async function requestPasskeyLogin(useBrowserAutofill: boolean, remember: () => boolean, signal?: AbortSignal, legacy = false): Promise<string> {
  if (signal?.aborted) {
    throw abortedError()
  }
  // One ceremony carries one RP ID: {legacy:true} asks for the options of the
  // older host's RP ID, for passkeys registered before a move.
  const optionsJSON = await postJson<PublicKeyCredentialRequestOptionsJSON>('/login/options', legacy ? { legacy: true } : {})
  if (signal?.aborted) {
    throw abortedError()
  }
  const assertion = await startAuthentication({ optionsJSON, useBrowserAutofill })
  // "Stay logged in": the assertion travels as a raw JSON body, which Symfony's
  // remember-me listener never inspects — it reads the standard `_remember_me`
  // parameter from attributes/query/form fields only. Carry the choice in the
  // query string instead, and read it at submit time (not ceremony start) so
  // the checkbox state at the moment the user picks a passkey counts.
  const resultPath = remember() ? '/login/passkey?_remember_me=1' : '/login/passkey'
  const result = await postJson<{ ok?: boolean; redirect?: string; legacyPasskey?: LegacyPasskeyNoticeData | null }>(resultPath, assertion as unknown as Record<string, unknown>)
  // The full login navigates and reads the notice from APP_CONFIG; the in-place
  // re-login stays on the page and needs it from here.
  setLegacyPasskeyNotice(result.legacyPasskey ?? null)

  return result.redirect ?? '/'
}

/** Explicit ("Sign in with a passkey" button) modal login. */
export function loginWithPasskey(remember: () => boolean): Promise<string> {
  return requestPasskeyLogin(false, remember)
}

/**
 * The refusal of a password login whose account signs in with its passkey: with
 * a legacy RP ID configured it names the second button too, since the first one
 * does not offer passkeys of the older host.
 */
export function passkeyRequiredMessage(legacyRpId: string | null | undefined): string {
  return legacyRpId ? m.login_passkey_required_legacy({ host: legacyRpId }) : m.login_passkey_required()
}

/** Explicit modal login with a passkey of the legacy RP ID (an older host). */
export function loginWithLegacyPasskey(remember: () => boolean): Promise<string> {
  return requestPasskeyLogin(false, remember, undefined, true)
}

/**
 * Conditional-UI ("autofill") passkey login, started in the background from
 * page load. Resolves to a redirect once the user picks a passkey from the
 * username field's autofill; rejects if aborted (via `signal` before the
 * ceremony, or {@see cancelPasskeyCeremony} during it) or on error — callers
 * stay quiet on the ceremony rejections and surface only a server rejection.
 */
export function loginWithPasskeyAutofill(remember: () => boolean, signal?: AbortSignal): Promise<string> {
  return requestPasskeyLogin(true, remember, signal)
}

/**
 * Cancel any in-flight passkey ceremony. The background autofill request must
 * not outlive the login form's credentials phase — otherwise it could resolve
 * and redirect the user mid-2FA. A NEW startAuthentication (the explicit button)
 * already aborts a prior ceremony on its own; this is for the paths that don't
 * start one (leaving the credentials phase, unmounting).
 */
export function cancelPasskeyCeremony(): void {
  WebAuthnAbortService.cancelCeremony()
}

export async function listPasskeys(): Promise<Passkey[]> {
  return (await getJson<{ passkeys: Passkey[] }>('/settings/security/passkeys/list')).passkeys
}

export async function deletePasskey(id: number): Promise<void> {
  await postJson('/settings/security/passkeys/delete', { id })
}
