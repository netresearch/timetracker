<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Service\Security;

use App\Entity\WebauthnCredential;
use App\Service\ClockInterface;
use DateTimeImmutable;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

use function strtolower;
use function trim;

/**
 * The relying party IDs of the passkeys (ADR-018 D3). New passkeys are
 * registered for WEBAUTHN_RP_ID. WEBAUTHN_LEGACY_RP_ID names the RP ID of
 * passkeys registered before a move to a new host: they keep signing in until
 * they are replaced, and a sign-in with one shows a notice. Empty, or equal to
 * WEBAUTHN_RP_ID, switches the legacy ID off. After WEBAUTHN_LEGACY_RP_ID_DEADLINE
 * (the last day, in PHP's default timezone) the legacy ID is off as well;
 * stored passkeys of it stay marked as old.
 */
final readonly class PasskeyRpIds
{
    /** The configured legacy RP ID, whether or not its deadline has passed. */
    private ?string $legacy;

    private ?string $deadline;

    public function __construct(
        #[Autowire(env: 'WEBAUTHN_RP_ID')]
        private string $current,
        #[Autowire(env: 'WEBAUTHN_LEGACY_RP_ID')]
        string $legacy,
        #[Autowire(env: 'WEBAUTHN_LEGACY_RP_ID_DEADLINE')]
        string $deadline,
        private ClockInterface $clock,
    ) {
        // Host names: compare without case and surrounding whitespace.
        $legacy = strtolower(trim($legacy));
        $this->legacy = '' === $legacy || $legacy === strtolower(trim($current)) ? null : $legacy;

        // A malformed date is dropped, not fatal: the notice then names no date
        // and the legacy ID does not expire.
        $deadline = trim($deadline);
        $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $deadline);
        $this->deadline = false !== $parsed && $parsed->format('Y-m-d') === $deadline ? $deadline : null;
    }

    /** The RP ID new passkeys are registered for. */
    public function current(): string
    {
        return $this->current;
    }

    /**
     * The RP ID older passkeys may still sign in with, or null when none is
     * configured or its deadline has passed.
     */
    public function legacy(): ?string
    {
        // Y-m-d strings compare in date order. Asked per call, not once at
        // construction, so a long-running worker sees the day change.
        if (null !== $this->deadline && $this->clock->today()->format('Y-m-d') > $this->deadline) {
            return null;
        }

        return $this->legacy;
    }

    /** The last day older passkeys work (Y-m-d), or null. */
    public function deadline(): ?string
    {
        return null === $this->legacy() ? null : $this->deadline;
    }

    /**
     * Whether an assertion's RP ID is the legacy one, so the sign-in shows the
     * notice.
     */
    public function isLegacy(?string $rpId): bool
    {
        $legacy = $this->legacy();

        return null !== $legacy && null !== $rpId && strtolower($rpId) === $legacy;
    }

    /**
     * Whether an assertion verified against this RP ID may sign in: the current
     * one, or the legacy one until its deadline. Null is the bundle's request
     * profile, which always carries WEBAUTHN_RP_ID.
     */
    public function accepts(?string $rpId): bool
    {
        return null === $rpId
            || strtolower(trim($rpId)) === strtolower(trim($this->current))
            || $this->isLegacy($rpId);
    }

    /**
     * Whether a stored passkey belongs to another RP ID than new passkeys do. A
     * row with a stored RP ID stays marked after WEBAUTHN_LEGACY_RP_ID is
     * removed; a row without one is marked only while a legacy ID is set.
     */
    public function isOld(WebauthnCredential $credential): bool
    {
        return strtolower(trim($this->of($credential))) !== strtolower(trim($this->current));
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
