<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Controller\Settings;

use App\Controller\BaseController;
use App\Model\JsonResponse;
use App\Service\Security\LegacyPasskeyNotice;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;

/**
 * Hides the notice about a passkey of the legacy RP ID for the rest of this
 * login session ({@see LegacyPasskeyNotice}). The next sign-in with such a
 * passkey shows it again.
 */
final class LegacyPasskeyNoticeDismissAction extends BaseController
{
    public function __construct(private readonly LegacyPasskeyNotice $notice)
    {
    }

    #[Route(path: '/settings/security/passkeys/legacy-notice/dismiss', name: 'settings_passkey_legacy_notice_dismiss', methods: ['POST'])]
    #[IsGranted('IS_AUTHENTICATED')]
    public function __invoke(Request $request): JsonResponse
    {
        if ($request->hasSession()) {
            $this->notice->dismiss($request->getSession());
        }

        return new JsonResponse(['success' => true]);
    }
}
