<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\EventSubscriber;

use App\Service\Security\PasskeyRpIds;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Security\Core\Exception\BadCredentialsException;
use Symfony\Component\Security\Http\Event\CheckPassportEvent;
use Webauthn\Bundle\Security\Http\Authenticator\Passport\Credentials\WebauthnCredentials;
use Webauthn\PublicKeyCredentialRequestOptions;

/**
 * Refuses a passkey sign-in verified against an RP ID that may no longer sign
 * in ({@see PasskeyRpIds::accepts()}): after WEBAUTHN_LEGACY_RP_ID_DEADLINE the
 * login options no longer offer the legacy RP ID, and this closes the gap for
 * options fetched before the deadline and answered after it. The firewall's
 * failure handler answers 401.
 */
final readonly class LegacyPasskeyDeadlineSubscriber implements EventSubscriberInterface
{
    public function __construct(private PasskeyRpIds $rpIds)
    {
    }

    public static function getSubscribedEvents(): array
    {
        return [CheckPassportEvent::class => 'onCheckPassport'];
    }

    public function onCheckPassport(CheckPassportEvent $event): void
    {
        $passport = $event->getPassport();
        if (!$passport->hasBadge(WebauthnCredentials::class)) {
            return;
        }

        $credentials = $passport->getBadge(WebauthnCredentials::class);
        if (!$credentials instanceof WebauthnCredentials) {
            return;
        }

        $options = $credentials->getPublicKeyCredentialOptions();
        if ($options instanceof PublicKeyCredentialRequestOptions && !$this->rpIds->accepts($options->rpId)) {
            throw new BadCredentialsException('The deadline for passkeys of this relying party ID has passed.');
        }
    }
}
