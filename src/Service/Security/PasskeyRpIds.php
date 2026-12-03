<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Service\Security;

use App\Entity\WebauthnCredential;
use DateTimeImmutable;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

use function trim;

/**
 * The relying party IDs of the passkeys (ADR-018 D3). New passkeys are
 * registered for WEBAUTHN_RP_ID. WEBAUTHN_LEGACY_RP_ID names the RP ID of
 * passkeys registered before a move to a new host: they keep signing in until
 * they are replaced, and a sign-in with one shows a notice. Empty, or equal to
 * WEBAUTHN_RP_ID, switches the legacy ID off.
 */
final readonly class PasskeyRpIds
{
    private ?string $legacy;

    private ?string $deadline;

    public function __construct(
        #[Autowire(env: 'WEBAUTHN_RP_ID')]
        private string $current,
        #[Autowire(env: 'WEBAUTHN_LEGACY_RP_ID')]
        string $legacy,
        #[Autowire(env: 'WEBAUTHN_LEGACY_RP_ID_DEADLINE')]
        string $deadline,
    ) {
        $legacy = trim($legacy);
        $this->legacy = '' === $legacy || $legacy === $current ? null : $legacy;

        // A malformed date is dropped, not fatal: the notice then names no date.
        $deadline = trim($deadline);
        $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $deadline);
        $this->deadline = false !== $parsed && $parsed->format('Y-m-d') === $deadline ? $deadline : null;
    }

    /** The RP ID new passkeys are registered for. */
    public function current(): string
    {
        return $this->current;
    }

    /** The RP ID of older passkeys, or null when none is configured. */
    public function legacy(): ?string
    {
        return $this->legacy;
    }

    /** The last day older passkeys are meant to work (Y-m-d), or null. */
    public function deadline(): ?string
    {
        return null === $this->legacy ? null : $this->deadline;
    }

    public function isLegacy(?string $rpId): bool
    {
        return null !== $this->legacy && $rpId === $this->legacy;
    }

    /**
     * The RP ID a stored passkey belongs to. A row without one predates the
     * column and was registered for the RP ID configured then, which is the
     * legacy ID once one is set.
     */
    public function of(WebauthnCredential $credential): string
    {
        return $credential->getRpId() ?? $this->legacy ?? $this->current;
    }
}
