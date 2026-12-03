<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Security\Webauthn;

use App\Entity\WebauthnCredential;
use App\Repository\WebauthnCredentialRepository;
use App\Service\Security\LegacyPasskeyNotice;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Http\Authentication\AuthenticationSuccessHandlerInterface;
use Symfony\Component\Security\Http\Util\TargetPathTrait;
use Webauthn\Bundle\Security\Authentication\Token\WebauthnToken;
use Webauthn\Bundle\Security\Handler\SuccessHandler;
use Webauthn\PublicKeyCredential;
use Webauthn\PublicKeyCredentialOptions;
use Webauthn\PublicKeyCredentialRequestOptions;
use Webauthn\PublicKeyCredentialUserEntity;

/**
 * Passkey LOGIN succeeded (ADR-018 D3). Returns the SPA's usual login shape
 * ({ok, redirect}) instead of the bundle's default {status:ok}, honouring a deep
 * link saved before login (TargetPathTrait) — same behaviour as the password and
 * TOTP success handlers. A passkey with user-verification is inherently two
 * factors (device + biometric/PIN), so it is NOT sent through the TOTP challenge:
 * scheb matches its trigger token by exact class and a WebauthnToken is not in
 * the configured security_tokens list.
 *
 * The RP ID the assertion was verified against (that of the stored request
 * options) is stored on a credential that has none yet, and a passkey of the
 * legacy RP ID sets the notice that asks for a new one ({@see LegacyPasskeyNotice}).
 * The response carries that notice as `legacyPasskey` for the in-place re-login.
 */
final readonly class PasskeyLoginSuccessHandler implements SuccessHandler, AuthenticationSuccessHandlerInterface
{
    use TargetPathTrait;

    public function __construct(
        private WebauthnCredentialRepository $credentials,
        private LegacyPasskeyNotice $notice,
    ) {
    }

    public function onSuccess(
        Request $request,
        ?PublicKeyCredential $publicKeyCredential = null,
        ?PublicKeyCredentialOptions $publicKeyCredentialOptions = null,
        ?PublicKeyCredentialUserEntity $userEntity = null,
    ): JsonResponse {
        return $this->jsonRedirect($request);
    }

    public function onAuthenticationSuccess(Request $request, TokenInterface $token): JsonResponse
    {
        if ($token instanceof WebauthnToken) {
            $this->recordRpId($request, $token);
        }

        return $this->jsonRedirect($request);
    }

    private function recordRpId(Request $request, WebauthnToken $token): void
    {
        $options = $token->getPublicKeyCredentialOptions();
        $rpId = $options instanceof PublicKeyCredentialRequestOptions ? $options->rpId : null;
        if (null === $rpId) {
            return;
        }

        $credential = $this->credentials->findOneByCredentialId($token->getPublicKeyCredentialDescriptor()->id);
        if ($credential instanceof WebauthnCredential && null === $credential->getRpId()) {
            $credential->setRpId($rpId);
            $this->credentials->saveCredentialRecord($credential);
        }

        if ($request->hasSession()) {
            $this->notice->signedInWith($request->getSession(), $rpId);
        }
    }

    private function jsonRedirect(Request $request): JsonResponse
    {
        $targetPath = $request->hasSession()
            ? $this->getTargetPath($request->getSession(), 'main')
            : null;
        $redirect = null !== $targetPath && '' !== $targetPath ? $targetPath : '/';

        return new JsonResponse([
            'ok' => true,
            'redirect' => $redirect,
            'legacyPasskey' => $request->hasSession() ? $this->notice->current($request->getSession()) : null,
        ]);
    }
}
