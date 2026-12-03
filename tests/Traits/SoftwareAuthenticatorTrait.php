<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Traits;

use CBOR\ByteStringObject;
use CBOR\MapObject;
use CBOR\NegativeIntegerObject;
use CBOR\TextStringObject;
use CBOR\UnsignedIntegerObject;
use Closure;
use OpenSSLAsymmetricKey;
use Symfony\Component\HttpFoundation\Request;

use function assert;
use function base64_encode;
use function chr;
use function hash;
use function is_array;
use function is_string;
use function json_encode;
use function openssl_pkey_get_details;
use function openssl_pkey_new;
use function openssl_sign;
use function pack;
use function rtrim;
use function str_pad;
use function strlen;
use function strtr;

use const JSON_THROW_ON_ERROR;
use const JSON_UNESCAPED_SLASHES;
use const OPENSSL_ALGO_SHA256;
use const OPENSSL_KEYTYPE_EC;
use const STR_PAD_LEFT;

/**
 * A software authenticator for the passkey ceremonies over HTTP: an EC P-256
 * key, attestation "none", and the client data a browser would send. For
 * functional tests on {@see \Tests\AbstractWebTestCase}.
 */
trait SoftwareAuthenticatorTrait
{
    private function newKey(): OpenSSLAsymmetricKey
    {
        $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        assert($key instanceof OpenSSLAsymmetricKey);

        return $key;
    }

    /**
     * Runs the registration ceremony and returns the base64url user handle.
     *
     * @param array<mixed>|null $options creation options already fetched
     */
    private function register(OpenSSLAsymmetricKey $key, string $origin, string $rpId, string $credentialId, ?array $options = null): string
    {
        $options ??= $this->post('/settings/security/passkeys/options', []);
        self::assertIsArray($options['user'] ?? null);
        self::assertIsString($options['user']['id'] ?? null);

        $details = openssl_pkey_get_details($key);
        assert(is_array($details) && is_array($details['ec']) && is_string($details['ec']['x']) && is_string($details['ec']['y']));
        $publicKey = MapObject::create()
            ->add(UnsignedIntegerObject::create(1), UnsignedIntegerObject::create(2))
            ->add(UnsignedIntegerObject::create(3), NegativeIntegerObject::create(-7))
            ->add(NegativeIntegerObject::create(-1), UnsignedIntegerObject::create(1))
            ->add(NegativeIntegerObject::create(-2), ByteStringObject::create(str_pad($details['ec']['x'], 32, "\0", STR_PAD_LEFT)))
            ->add(NegativeIntegerObject::create(-3), ByteStringObject::create(str_pad($details['ec']['y'], 32, "\0", STR_PAD_LEFT)));
        // Flags: user present, user verified, attested credential data; zero AAGUID.
        $authData = $this->authData(0x45, 0, $rpId)
            . str_pad('', 16, "\0") . pack('n', strlen($credentialId)) . $credentialId . $publicKey;
        $attestation = MapObject::create()
            ->add(TextStringObject::create('fmt'), TextStringObject::create('none'))
            ->add(TextStringObject::create('attStmt'), MapObject::create())
            ->add(TextStringObject::create('authData'), ByteStringObject::create($authData));

        $this->post('/settings/security/passkeys', $this->credential($credentialId, [
            'clientDataJSON' => $this->base64Url($this->clientData('webauthn.create', $options['challenge'] ?? null, $origin)),
            'attestationObject' => $this->base64Url((string) $attestation),
            'transports' => [],
        ]));

        return $options['user']['id'];
    }

    /**
     * Runs the login ceremony. `$optionsBody` goes to /login/options; `$rpId` is
     * the RP ID the authenticator signs, as a browser would for the passkey.
     * `$afterOptions` runs between the options and the assertion.
     *
     * @param array<string, mixed> $optionsBody
     *
     * @return array<mixed> the response of /login/passkey
     */
    private function login(OpenSSLAsymmetricKey $key, string $origin, string $userHandle, string $rpId, string $credentialId, array $optionsBody = [], ?Closure $afterOptions = null): array
    {
        $this->client->getCookieJar()->clear();
        $options = $this->post('/login/options', $optionsBody);
        if (null !== $afterOptions) {
            $afterOptions();
        }

        // Flags: user present, user verified.
        $authData = $this->authData(0x05, 1, $rpId);
        $clientData = $this->clientData('webauthn.get', $options['challenge'] ?? null, $origin);
        $signature = '';
        self::assertTrue(openssl_sign($authData . hash('sha256', $clientData, true), $signature, $key, OPENSSL_ALGO_SHA256));
        assert(is_string($signature));

        return $this->post('/login/passkey', $this->credential($credentialId, [
            'clientDataJSON' => $this->base64Url($clientData),
            'authenticatorData' => $this->base64Url($authData),
            'signature' => $this->base64Url($signature),
            'userHandle' => $userHandle,
        ]));
    }

    /** @param int<0, 255> $flags */
    private function authData(int $flags, int $counter, string $rpId): string
    {
        return hash('sha256', $rpId, true) . chr($flags) . pack('N', $counter);
    }

    private function clientData(string $type, mixed $challenge, string $origin): string
    {
        self::assertIsString($challenge);

        return json_encode(
            ['type' => $type, 'challenge' => $challenge, 'origin' => $origin, 'crossOrigin' => false],
            JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES,
        );
    }

    /**
     * @param array<string, mixed> $response
     *
     * @return array<string, mixed>
     */
    private function credential(string $credentialId, array $response): array
    {
        return [
            'id' => $this->base64Url($credentialId),
            'rawId' => $this->base64Url($credentialId),
            'type' => 'public-key',
            'response' => $response,
            'clientExtensionResults' => [],
        ];
    }

    private function base64Url(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }

    /**
     * @param array<string, mixed> $body
     *
     * @return array<mixed>
     */
    private function post(string $path, array $body): array
    {
        $this->client->request(
            Request::METHOD_POST,
            $path,
            [],
            [],
            ['CONTENT_TYPE' => 'application/json'],
            [] === $body ? '{}' : json_encode($body, JSON_THROW_ON_ERROR),
        );

        return $this->getJsonResponse($this->client->getResponse());
    }
}
