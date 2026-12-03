<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller;

use App\Entity\WebauthnCredential;
use Doctrine\ORM\EntityManagerInterface;
use OpenSSLAsymmetricKey;
use Override;
use Symfony\Component\HttpFoundation\Request;
use Tests\AbstractWebTestCase;
use Tests\Traits\RemovesEnvironmentVariablesTrait;
use Tests\Traits\SoftwareAuthenticatorTrait;

use function json_decode;
use function preg_match;
use function rtrim;

use const JSON_THROW_ON_ERROR;

/**
 * Moving passkeys to a new RP ID (ADR-018 D3): new passkeys are registered for
 * WEBAUTHN_RP_ID, passkeys of WEBAUTHN_LEGACY_RP_ID keep signing in through a
 * second set of login options, and only a sign-in with such a passkey sets the
 * notice. A software authenticator runs the ceremonies over HTTP. The kernel is
 * not rebooted between requests, so every test sets the environment first.
 *
 * @internal
 *
 * @coversNothing
 */
final class PasskeyLegacyRpIdTest extends AbstractWebTestCase
{
    use RemovesEnvironmentVariablesTrait;
    use SoftwareAuthenticatorTrait;

    private const string CURRENT = 'tt.example.org';

    private const string LEGACY = 'tt.example.com';

    private const string OLD_ORIGIN = 'https://tt.example.com';

    private const string NEW_ORIGIN = 'https://tt.example.org';

    private const string CREDENTIAL_ID = 'legacy-rp-id-credential-id-0001';

    /** @var array<mixed> */
    private array $envBackup = [];

    #[Override]
    protected function setUp(): void
    {
        $this->envBackup = $_ENV;
        $_ENV['WEBAUTHN_RP_ID'] = self::CURRENT;
        $_ENV['WEBAUTHN_ALLOWED_ORIGINS'] = self::OLD_ORIGIN . ',' . self::NEW_ORIGIN;
        $_ENV['WEBAUTHN_LEGACY_RP_ID'] = self::LEGACY;
        $_ENV['WEBAUTHN_LEGACY_RP_ID_DEADLINE'] = '2026-12-31';
        parent::setUp();
    }

    #[Override]
    protected function tearDown(): void
    {
        $this->restoreEnvironmentVariables();
        $_ENV = $this->envBackup;
        parent::tearDown();
    }

    public function testRegistrationUsesTheCurrentRpIdAndStoresIt(): void
    {
        $options = $this->post('/settings/security/passkeys/options', []);
        self::assertIsArray($options['rp'] ?? null);
        self::assertSame(self::CURRENT, $options['rp']['id'] ?? null);

        $this->register($this->newKey(), self::NEW_ORIGIN, self::CURRENT, self::CREDENTIAL_ID, $options);
        $this->assertStatusCode(201);

        self::assertSame(self::CURRENT, $this->storedRpId());
        self::assertSame([['rpId' => self::CURRENT, 'legacy' => false]], $this->listedRpIds());
    }

    public function testLoginOptionsCarryTheCurrentOrTheLegacyRpId(): void
    {
        $this->client->getCookieJar()->clear();

        self::assertSame(self::CURRENT, $this->post('/login/options', [])['rpId'] ?? null);
        self::assertSame(self::LEGACY, $this->post('/login/options', ['legacy' => true])['rpId'] ?? null);
    }

    public function testAPasskeyOfTheLegacyRpIdSignsInAndSetsTheNotice(): void
    {
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, self::LEGACY, self::CREDENTIAL_ID, ['legacy' => true]);

        $this->assertStatusCode(200);
        self::assertTrue($result['ok'] ?? null);
        $notice = ['rpId' => self::LEGACY, 'deadline' => '2026-12-31'];
        self::assertSame($notice, $result['legacyPasskey'] ?? null);
        self::assertSame($notice, $this->appConfig()['legacyPasskeyNotice'] ?? null);
        // The verified RP ID is stored on the row that had none.
        self::assertSame(self::LEGACY, $this->storedRpId());
        self::assertSame([['rpId' => self::LEGACY, 'legacy' => true]], $this->listedRpIds());
    }

    public function testAPasskeyOfTheLegacyRpIdSignsInOnTheOldOrigin(): void
    {
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        $result = $this->login($key, self::OLD_ORIGIN, $userHandle, self::LEGACY, self::CREDENTIAL_ID, ['legacy' => true]);

        $this->assertStatusCode(200);
        self::assertIsArray($result['legacyPasskey'] ?? null);
        self::assertSame(self::LEGACY, $result['legacyPasskey']['rpId'] ?? null);
    }

    public function testDismissingHidesTheNoticeForTheSession(): void
    {
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);
        $this->login($key, self::NEW_ORIGIN, $userHandle, self::LEGACY, self::CREDENTIAL_ID, ['legacy' => true]);
        $this->assertStatusCode(200);

        $this->post('/settings/security/passkeys/legacy-notice/dismiss', []);

        $this->assertStatusCode(200);
        self::assertPresentAndNull('legacyPasskeyNotice', $this->appConfig());
    }

    public function testAPasskeyOfTheCurrentRpIdSignsInWithoutTheNotice(): void
    {
        $key = $this->newKey();
        $userHandle = $this->register($key, self::NEW_ORIGIN, self::CURRENT, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, self::CURRENT, self::CREDENTIAL_ID, []);

        $this->assertStatusCode(200);
        self::assertTrue($result['ok'] ?? null);
        self::assertPresentAndNull('legacyPasskey', $result);
        self::assertPresentAndNull('legacyPasskeyNotice', $this->appConfig());
    }

    public function testALegacyPasskeyDoesNotPassTheCurrentOptions(): void
    {
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        $this->login($key, self::NEW_ORIGIN, $userHandle, self::LEGACY, self::CREDENTIAL_ID, []);

        $this->assertStatusCode(401);
    }

    public function testACurrentPasskeyDoesNotPassTheLegacyOptions(): void
    {
        $key = $this->newKey();
        $userHandle = $this->register($key, self::NEW_ORIGIN, self::CURRENT, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);

        $this->login($key, self::NEW_ORIGIN, $userHandle, self::CURRENT, self::CREDENTIAL_ID, ['legacy' => true]);

        $this->assertStatusCode(401);
    }

    public function testAMalformedDeadlineLeavesTheNoticeWithoutADate(): void
    {
        $_ENV['WEBAUTHN_LEGACY_RP_ID_DEADLINE'] = '31.12.2026';
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, self::LEGACY, self::CREDENTIAL_ID, ['legacy' => true]);

        $this->assertStatusCode(200);
        self::assertSame(['rpId' => self::LEGACY, 'deadline' => null], $result['legacyPasskey'] ?? null);
    }

    public function testWithoutALegacyRpIdNothingChanges(): void
    {
        $this->removeEnvironmentVariables(['WEBAUTHN_LEGACY_RP_ID', 'WEBAUTHN_LEGACY_RP_ID_DEADLINE']);
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        self::assertSame([['rpId' => self::CURRENT, 'legacy' => false]], $this->listedRpIds());
        self::assertPresentAndNull('passkeyLegacyRpId', $this->appConfig());

        $this->client->getCookieJar()->clear();
        // Refused like a username: the firewall's failure handler answers 401.
        $this->post('/login/options', ['legacy' => true]);
        $this->assertStatusCode(401);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, self::CURRENT, self::CREDENTIAL_ID, []);
        $this->assertStatusCode(200);
        self::assertPresentAndNull('legacyPasskey', $result);
    }

    public function testAPasskeyStoredForTheOldRpIdStaysMarkedWithoutALegacyRpId(): void
    {
        $this->removeEnvironmentVariables(['WEBAUTHN_LEGACY_RP_ID', 'WEBAUTHN_LEGACY_RP_ID_DEADLINE']);
        $this->register($this->newKey(), self::NEW_ORIGIN, self::CURRENT, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);
        $this->entityManager()
            ->createQuery('UPDATE ' . WebauthnCredential::class . " c SET c.rpId = '" . self::LEGACY . "'")
            ->execute();

        self::assertSame([['rpId' => self::LEGACY, 'legacy' => true]], $this->listedRpIds());
    }

    public function testALegacyRpIdEqualToTheCurrentOneIsOff(): void
    {
        $_ENV['WEBAUTHN_LEGACY_RP_ID'] = self::CURRENT;
        $key = $this->newKey();
        $userHandle = $this->register($key, self::NEW_ORIGIN, self::CURRENT, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, self::CURRENT, self::CREDENTIAL_ID, []);

        $this->assertStatusCode(200);
        self::assertPresentAndNull('legacyPasskey', $result);
    }

    /**
     * A passkey registered before the move: the row has no RP ID, as after the
     * migration, and the authenticator signs for the legacy RP ID.
     */
    private function registerOldPasskey(OpenSSLAsymmetricKey $key): string
    {
        $userHandle = $this->register($key, self::NEW_ORIGIN, self::CURRENT, self::CREDENTIAL_ID);
        $this->assertStatusCode(201);
        $this->entityManager()
            ->createQuery('UPDATE ' . WebauthnCredential::class . ' c SET c.rpId = NULL')
            ->execute();
        $this->entityManager()->clear();

        return $userHandle;
    }

    /**
     * @param array<mixed> $data
     */
    private static function assertPresentAndNull(string $key, array $data): void
    {
        self::assertArrayHasKey($key, $data);
        self::assertNull($data[$key]);
    }

    private function storedRpId(): ?string
    {
        $this->entityManager()->clear();
        $credentials = $this->entityManager()->getRepository(WebauthnCredential::class)->findAll();
        self::assertCount(1, $credentials);

        return $credentials[0]->getRpId();
    }

    /**
     * @return list<array{rpId: mixed, legacy: mixed}>
     */
    private function listedRpIds(): array
    {
        $this->client->request(Request::METHOD_GET, '/settings/security/passkeys/list', [], [], ['HTTP_ACCEPT' => 'application/json']);
        $this->assertStatusCode(200);
        $passkeys = $this->getJsonResponse($this->client->getResponse())['passkeys'] ?? null;
        self::assertIsArray($passkeys);

        $listed = [];
        foreach ($passkeys as $passkey) {
            self::assertIsArray($passkey);
            $listed[] = ['rpId' => $passkey['rpId'] ?? null, 'legacy' => $passkey['legacy'] ?? null];
        }

        return $listed;
    }

    /**
     * The SPA's APP_CONFIG for the current session.
     *
     * @return array<mixed>
     */
    private function appConfig(): array
    {
        $this->client->request(Request::METHOD_GET, '/ui/');
        $this->assertStatusCode(200);
        $html = (string) $this->client->getResponse()->getContent();
        // JSON_HEX_TAG escapes every "<" inside APP_CONFIG, so it ends at </script>.
        self::assertSame(1, preg_match('/window\.APP_CONFIG = ([^<]*+)<\/script>/', $html, $match));
        $config = json_decode(rtrim($match[1], "; \n"), true, 512, JSON_THROW_ON_ERROR);
        self::assertIsArray($config);

        return $config;
    }

    private function entityManager(): EntityManagerInterface
    {
        self::assertNotNull($this->serviceContainer);
        $manager = $this->serviceContainer->get('doctrine')->getManager();
        self::assertInstanceOf(EntityManagerInterface::class, $manager);

        return $manager;
    }
}
