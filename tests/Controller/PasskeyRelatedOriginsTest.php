<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller;

use Iterator;
use Override;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Request;
use Tests\AbstractWebTestCase;
use Tests\Traits\RemovesEnvironmentVariablesTrait;
use Tests\Traits\SoftwareAuthenticatorTrait;

use function json_encode;

use const JSON_THROW_ON_ERROR;

/**
 * One RP ID, several origins (WebAuthn Related Origin Requests): a software
 * authenticator runs complete registration and login ceremonies over HTTP, and
 * /.well-known/webauthn publishes the configured origins.
 *
 * @internal
 *
 * @coversNothing
 */
final class PasskeyRelatedOriginsTest extends AbstractWebTestCase
{
    use RemovesEnvironmentVariablesTrait;
    use SoftwareAuthenticatorTrait;

    private const string RP_ID = 'tt.example.com';

    private const string CREDENTIAL_ID = 'related-origins-credential-id-01';

    private const string BOTH = ' https://tt.example.com , ,https://tt.example.org,';

    /** @var array<mixed> */
    private array $envBackup = [];

    #[Override]
    protected function setUp(): void
    {
        $this->envBackup = $_ENV;
        $_ENV['WEBAUTHN_RP_ID'] = self::RP_ID;
        parent::setUp();
    }

    #[Override]
    protected function tearDown(): void
    {
        $this->restoreEnvironmentVariables();
        $_ENV = $this->envBackup;
        parent::tearDown();
    }

    #[DataProvider('acceptedOriginProvider')]
    public function testAcceptsListedOriginsForRegistrationAndLogin(string $allowed, string $registrationOrigin, string $loginOrigin): void
    {
        $_ENV['WEBAUTHN_ALLOWED_ORIGINS'] = $allowed;
        $key = $this->newKey();

        $userHandle = $this->register($key, $registrationOrigin, self::RP_ID, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);
        self::assertTrue($this->getJsonResponse($this->client->getResponse())['success'] ?? null);

        $this->login($key, $loginOrigin, $userHandle, self::RP_ID, self::CREDENTIAL_ID);
        $this->assertStatusCode(200);
        self::assertTrue($this->getJsonResponse($this->client->getResponse())['ok'] ?? null);
    }

    /**
     * @return Iterator<string, array{string, string, string}>
     */
    public static function acceptedOriginProvider(): Iterator
    {
        yield 'first of two' => [self::BOTH, 'https://tt.example.com', 'https://tt.example.com'];
        yield 'second of two' => [self::BOTH, 'https://tt.example.org', 'https://tt.example.org'];
        yield 'registered on the first, used on the second' => [self::BOTH, 'https://tt.example.com', 'https://tt.example.org'];
        yield 'registered on the second, used on the first' => [self::BOTH, 'https://tt.example.org', 'https://tt.example.com'];
        yield 'single value' => ['https://tt.example.com', 'https://tt.example.com', 'https://tt.example.com'];
    }

    #[DataProvider('rejectedOriginProvider')]
    public function testRejectsAnUnlistedOriginForRegistration(string $allowed, string $origin): void
    {
        $_ENV['WEBAUTHN_ALLOWED_ORIGINS'] = $allowed;

        $this->register($this->newKey(), $origin, self::RP_ID, self::CREDENTIAL_ID);

        $this->assertStatusCode(422);
        self::assertFalse($this->getJsonResponse($this->client->getResponse())['success'] ?? null);
    }

    public function testRejectsTheRpIdHostWhenTheVariableIsEmpty(): void
    {
        $_ENV['WEBAUTHN_ALLOWED_ORIGINS'] = '';

        $this->register($this->newKey(), 'https://tt.example.com', self::RP_ID, self::CREDENTIAL_ID);

        $this->assertStatusCode(422);
    }

    public function testRejectsTheRpIdHostWhenTheVariableIsMissing(): void
    {
        $this->removeEnvironmentVariables(['WEBAUTHN_ALLOWED_ORIGINS']);

        $this->register($this->newKey(), 'https://tt.example.com', self::RP_ID, self::CREDENTIAL_ID);

        $this->assertStatusCode(422);
    }

    #[DataProvider('rejectedOriginProvider')]
    public function testRejectsAnUnlistedOriginForLogin(string $allowed, string $origin): void
    {
        // One list for both ceremonies: the test client never reboots the kernel,
        // so the first ceremony fixes the list.
        $_ENV['WEBAUTHN_ALLOWED_ORIGINS'] = $allowed;
        $key = $this->newKey();
        $userHandle = $this->register($key, 'https://tt.example.com', self::RP_ID, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);

        $this->login($key, $origin, $userHandle, self::RP_ID, self::CREDENTIAL_ID);

        $this->assertStatusCode(401);
        self::assertFalse($this->getJsonResponse($this->client->getResponse())['ok'] ?? null);
    }

    /**
     * @return Iterator<string, array{string, string}>
     */
    public static function rejectedOriginProvider(): Iterator
    {
        yield 'unlisted' => [self::BOTH, 'https://tt.example.net'];
        yield 'subdomain of a listed origin' => [self::BOTH, 'https://sub.tt.example.org'];
        yield 'other port' => [self::BOTH, 'https://tt.example.org:8443'];
        yield 'plain http' => [self::BOTH, 'http://tt.example.org'];
        yield 'wildcard entry' => ['https://tt.example.com,https://*.example.org', 'https://tt.example.org'];
        yield 'second origin with a single value' => ['https://tt.example.com', 'https://tt.example.org'];
    }

    /**
     * @param list<string> $expected
     */
    #[DataProvider('wellKnownProvider')]
    public function testWellKnownListsTheOriginsWithoutLogin(string $allowed, array $expected): void
    {
        $_ENV['WEBAUTHN_ALLOWED_ORIGINS'] = $allowed;
        $this->client->getCookieJar()->clear();

        $this->client->request(Request::METHOD_GET, '/.well-known/webauthn');

        $this->assertStatusCode(200);
        self::assertSame('application/json', $this->client->getResponse()->headers->get('Content-Type'));
        self::assertSame(
            json_encode(['origins' => $expected], JSON_THROW_ON_ERROR),
            $this->client->getResponse()->getContent(),
        );
    }

    /**
     * @return Iterator<string, array{string, list<string>}>
     */
    public static function wellKnownProvider(): Iterator
    {
        yield 'two origins' => [self::BOTH, ['https://tt.example.com', 'https://tt.example.org']];
        yield 'single value' => ['https://tt.example.com', ['https://tt.example.com']];
    }
}
