<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Security\Webauthn;

use App\Service\Security\PasskeyRpIds;
use Symfony\Component\DependencyInjection\Attribute\AsDecorator;
use Symfony\Component\DependencyInjection\Attribute\AutowireDecorated;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Webauthn\Bundle\CredentialOptionsBuilder\PublicKeyCredentialRequestOptionsBuilder;
use Webauthn\PublicKeyCredentialRequestOptions;
use Webauthn\PublicKeyCredentialUserEntity;

use function is_array;
use function json_decode;

/**
 * Passkey login options (/login/options) for the usernameless flow only
 * (ADR-018 D3; the SPA always posts {}). The anonymous endpoint refuses a
 * username: the bundle would look the account up, mint its passkey handle and
 * answer an existing account differently from an unknown one.
 *
 * {"legacy":true} asks for the options of the legacy RP ID ({@see PasskeyRpIds}),
 * for passkeys registered before a move to a new host. One ceremony carries one
 * RP ID, and the assertion is verified against the RP ID of the stored options,
 * so the client picks one of the two configured IDs, never a value of its own.
 * After WEBAUTHN_LEGACY_RP_ID_DEADLINE it is refused like an unconfigured one.
 */
#[AsDecorator('webauthn.controller.request.options_builder.firewall.main')]
final readonly class UsernamelessRequestOptionsBuilder implements PublicKeyCredentialRequestOptionsBuilder
{
    public function __construct(
        #[AutowireDecorated]
        private PublicKeyCredentialRequestOptionsBuilder $inner,
        private PasskeyRpIds $rpIds,
    ) {
    }

    public function getFromRequest(Request $request, ?PublicKeyCredentialUserEntity &$userEntity = null): PublicKeyCredentialRequestOptions
    {
        $body = json_decode($request->getContent(), true);
        if (is_array($body) && null !== ($body['username'] ?? null)) {
            throw new BadRequestHttpException('Passkey login is usernameless.');
        }

        $legacy = is_array($body) && true === ($body['legacy'] ?? null);
        $legacyRpId = $this->rpIds->legacy();
        if ($legacy && null === $legacyRpId) {
            throw new BadRequestHttpException('No legacy relying party ID is configured, or its deadline has passed.');
        }

        $options = $this->inner->getFromRequest($request, $userEntity);
        if ($legacy) {
            $options->rpId = $legacyRpId;
        }

        return $options;
    }
}
