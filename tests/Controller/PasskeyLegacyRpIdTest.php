<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller;

use App\Entity\WebauthnCredential;
use CBOR\ByteStringObject;
use CBOR\MapObject;
use CBOR\NegativeIntegerObject;
use CBOR\TextStringObject;
use CBOR\UnsignedIntegerObject;
use Doctrine\ORM\EntityManagerInterface;
use OpenSSLAsymmetricKey;
use Override;
use Symfony\Component\HttpFoundation\Request;
use Tests\AbstractWebTestCase;
use Tests\Traits\RemovesEnvironmentVariablesTrait;

use function assert;
use function base64_encode;
use function chr;
use function hash;
use function is_array;
use function is_string;
use function json_decode;
use function json_encode;
use function openssl_pkey_get_details;
use function openssl_pkey_new;
use function openssl_sign;
use function pack;
use function preg_match;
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

        $this->register($this->newKey(), self::NEW_ORIGIN, $options);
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

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, ['legacy' => true], self::LEGACY);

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

        $result = $this->login($key, self::OLD_ORIGIN, $userHandle, ['legacy' => true], self::LEGACY);

        $this->assertStatusCode(200);
        self::assertIsArray($result['legacyPasskey'] ?? null);
        self::assertSame(self::LEGACY, $result['legacyPasskey']['rpId'] ?? null);
    }

    public function testDismissingHidesTheNoticeForTheSession(): void
    {
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);
        $this->login($key, self::NEW_ORIGIN, $userHandle, ['legacy' => true], self::LEGACY);
        $this->assertStatusCode(200);

        $this->post('/settings/security/passkeys/legacy-notice/dismiss', []);

        $this->assertStatusCode(200);
        self::assertPresentAndNull('legacyPasskeyNotice', $this->appConfig());
    }

    public function testAPasskeyOfTheCurrentRpIdSignsInWithoutTheNotice(): void
    {
        $key = $this->newKey();
        $userHandle = $this->register($key, self::NEW_ORIGIN);
        $this->assertStatusCode(201);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, [], self::CURRENT);

        $this->assertStatusCode(200);
        self::assertTrue($result['ok'] ?? null);
        self::assertPresentAndNull('legacyPasskey', $result);
        self::assertPresentAndNull('legacyPasskeyNotice', $this->appConfig());
    }

    public function testALegacyPasskeyDoesNotPassTheCurrentOptions(): void
    {
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        $this->login($key, self::NEW_ORIGIN, $userHandle, [], self::LEGACY);

        $this->assertStatusCode(401);
    }

    public function testACurrentPasskeyDoesNotPassTheLegacyOptions(): void
    {
        $key = $this->newKey();
        $userHandle = $this->register($key, self::NEW_ORIGIN);
        $this->assertStatusCode(201);

        $this->login($key, self::NEW_ORIGIN, $userHandle, ['legacy' => true], self::CURRENT);

        $this->assertStatusCode(401);
    }

    public function testAMalformedDeadlineLeavesTheNoticeWithoutADate(): void
    {
        $_ENV['WEBAUTHN_LEGACY_RP_ID_DEADLINE'] = '31.12.2026';
        $key = $this->newKey();
        $userHandle = $this->registerOldPasskey($key);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, ['legacy' => true], self::LEGACY);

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

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, [], self::CURRENT);
        $this->assertStatusCode(200);
        self::assertPresentAndNull('legacyPasskey', $result);
    }

    public function testALegacyRpIdEqualToTheCurrentOneIsOff(): void
    {
        $_ENV['WEBAUTHN_LEGACY_RP_ID'] = self::CURRENT;
        $key = $this->newKey();
        $userHandle = $this->register($key, self::NEW_ORIGIN);
        $this->assertStatusCode(201);

        $result = $this->login($key, self::NEW_ORIGIN, $userHandle, [], self::CURRENT);

        $this->assertStatusCode(200);
        self::assertPresentAndNull('legacyPasskey', $result);
    }

    /**
     * A passkey registered before the move: the row has no RP ID, as after the
     * migration, and the authenticator signs for the legacy RP ID.
     */
    private function registerOldPasskey(OpenSSLAsymmetricKey $key): string
    {
        $userHandle = $this->register($key, self::NEW_ORIGIN);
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
        self::assertSame(1, preg_match('/window\.APP_CONFIG = (\{.*?\});\s*<\/script>/s', $html, $match));
        $config = json_decode($match[1], true, 512, JSON_THROW_ON_ERROR);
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
    private function register(OpenSSLAsymmetricKey $key, string $origin, ?array $options = null): string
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
        $authData = $this->authData(0x45, 0)
            . str_pad('', 16, "\0") . pack('n', strlen(self::CREDENTIAL_ID)) . self::CREDENTIAL_ID . $publicKey;
        $attestation = MapObject::create()
            ->add(TextStringObject::create('fmt'), TextStringObject::create('none'))
            ->add(TextStringObject::create('attStmt'), MapObject::create())
            ->add(TextStringObject::create('authData'), ByteStringObject::create($authData));

        $this->post('/settings/security/passkeys', $this->credential([
            'clientDataJSON' => $this->base64Url($this->clientData('webauthn.create', $options['challenge'] ?? null, $origin)),
            'attestationObject' => $this->base64Url((string) $attestation),
            'transports' => [],
        ]));

        return $options['user']['id'];
    }

    /**
     * Runs the login ceremony. `$optionsBody` goes to /login/options; `$signedRpId`
     * is the RP ID the authenticator signs, as a browser would for the passkey.
     *
     * @param array<string, mixed> $optionsBody
     *
     * @return array<mixed> the response of /login/passkey
     */
    private function login(OpenSSLAsymmetricKey $key, string $origin, string $userHandle, array $optionsBody, string $signedRpId): array
    {
        $this->client->getCookieJar()->clear();
        $options = $this->post('/login/options', $optionsBody);
        $this->assertStatusCode(200);

        // Flags: user present, user verified.
        $authData = $this->authData(0x05, 1, $signedRpId);
        $clientData = $this->clientData('webauthn.get', $options['challenge'] ?? null, $origin);
        $signature = '';
        self::assertTrue(openssl_sign($authData . hash('sha256', $clientData, true), $signature, $key, OPENSSL_ALGO_SHA256));
        assert(is_string($signature));

        return $this->post('/login/passkey', $this->credential([
            'clientDataJSON' => $this->base64Url($clientData),
            'authenticatorData' => $this->base64Url($authData),
            'signature' => $this->base64Url($signature),
            'userHandle' => $userHandle,
        ]));
    }

    /** @param int<0, 255> $flags */
    private function authData(int $flags, int $counter, string $rpId = self::CURRENT): string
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
    private function credential(array $response): array
    {
        return [
            'id' => $this->base64Url(self::CREDENTIAL_ID),
            'rawId' => $this->base64Url(self::CREDENTIAL_ID),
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
