<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\EventSubscriber;

use App\Service\Security\LegacyPasskeyNotice;
use Symfony\Component\EventDispatcher\EventSubscriberInterface;
use Symfony\Component\Security\Http\Event\LoginSuccessEvent;
use Webauthn\Bundle\Security\Authentication\Token\WebauthnToken;

/**
 * A sign-in that is not a passkey sign-in (password, TOTP step, remember-me)
 * clears the legacy-passkey notice of the session: Symfony migrates the session
 * on login and keeps its attributes, so a notice set by an earlier passkey
 * sign-in would otherwise survive a password re-login. The passkey sign-in sets
 * or clears it itself ({@see \App\Security\Webauthn\PasskeyLoginSuccessHandler}).
 */
final readonly class LegacyPasskeyNoticeLoginSubscriber implements EventSubscriberInterface
{
    public function __construct(private LegacyPasskeyNotice $notice)
    {
    }

    public static function getSubscribedEvents(): array
    {
        return [LoginSuccessEvent::class => 'onLoginSuccess'];
    }

    public function onLoginSuccess(LoginSuccessEvent $event): void
    {
        $request = $event->getRequest();
        if ($event->getAuthenticatedToken() instanceof WebauthnToken || !$request->hasSession()) {
            return;
        }

        $this->notice->signedInWith($request->getSession(), null);
    }
}
