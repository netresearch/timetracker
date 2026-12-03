<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Service\Security;

use Symfony\Component\HttpFoundation\Session\SessionInterface;

/**
 * The notice after a sign-in with a passkey of the legacy RP ID: kept in the
 * session, so it lasts for that login and a dismissal holds until the next one.
 */
final readonly class LegacyPasskeyNotice
{
    private const string SESSION_KEY = 'passkey_legacy_rp_notice';

    public function __construct(private PasskeyRpIds $rpIds)
    {
    }

    /** Records which RP ID the passkey of this sign-in belongs to. */
    public function signedInWith(SessionInterface $session, ?string $rpId): void
    {
        if ($this->rpIds->isLegacy($rpId)) {
            $session->set(self::SESSION_KEY, true);

            return;
        }

        $session->remove(self::SESSION_KEY);
    }

    /** Hides the notice for the rest of this login session. */
    public function dismiss(SessionInterface $session): void
    {
        $session->remove(self::SESSION_KEY);
    }

    /**
     * @return array{rpId: string, deadline: string|null}|null
     */
    public function current(SessionInterface $session): ?array
    {
        $legacy = $this->rpIds->legacy();
        if (null === $legacy || true !== $session->get(self::SESSION_KEY)) {
            return null;
        }

        return ['rpId' => $legacy, 'deadline' => $this->rpIds->deadline()];
    }
}
