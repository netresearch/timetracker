<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Service\Security;

use App\Entity\WebauthnCredential;
use App\Service\Security\PasskeyRpIds;
use Iterator;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Uid\Uuid;
use Webauthn\TrustPath\EmptyTrustPath;

/**
 * @internal
 */
#[CoversClass(PasskeyRpIds::class)]
final class PasskeyRpIdsTest extends TestCase
{
    #[DataProvider('legacyProvider')]
    public function testLegacyRpId(string $legacy, ?string $expected): void
    {
        $rpIds = new PasskeyRpIds('tt.example.org', $legacy, '2026-12-31');

        self::assertSame($expected, $rpIds->legacy());
        self::assertSame(null !== $expected, $rpIds->isLegacy('tt.example.com'));
        self::assertFalse($rpIds->isLegacy('tt.example.org'));
        self::assertSame(null === $expected ? null : '2026-12-31', $rpIds->deadline());
    }

    /**
     * @return Iterator<string, array{string, string|null}>
     */
    public static function legacyProvider(): Iterator
    {
        yield 'set' => ['tt.example.com', 'tt.example.com'];
        yield 'surrounding whitespace' => [' tt.example.com ', 'tt.example.com'];
        yield 'empty' => ['', null];
        yield 'equal to the current RP ID' => ['tt.example.org', null];
        yield 'equal to the current RP ID but for case' => ['TT.Example.org', null];
        yield 'upper case' => ['TT.EXAMPLE.COM', 'tt.example.com'];
    }

    #[DataProvider('deadlineProvider')]
    public function testDeadline(string $deadline, ?string $expected): void
    {
        self::assertSame($expected, new PasskeyRpIds('tt.example.org', 'tt.example.com', $deadline)->deadline());
    }

    /**
     * @return Iterator<string, array{string, string|null}>
     */
    public static function deadlineProvider(): Iterator
    {
        yield 'date' => ['2026-12-31', '2026-12-31'];
        yield 'empty' => ['', null];
        yield 'german format' => ['31.12.2026', null];
        yield 'impossible day' => ['2026-02-30', null];
        yield 'with time' => ['2026-12-31T23:59', null];
    }

    public function testCredentialRpId(): void
    {
        $stored = $this->credential();
        $stored->setRpId('tt.example.org');
        $legacyOn = new PasskeyRpIds('tt.example.org', 'tt.example.com', '');
        $legacyOff = new PasskeyRpIds('tt.example.org', '', '');

        self::assertSame('tt.example.org', $legacyOn->of($stored));
        // A row without an RP ID predates the column: legacy if one is set.
        self::assertSame('tt.example.com', $legacyOn->of($this->credential()));
        self::assertSame('tt.example.org', $legacyOff->of($this->credential()));
    }

    public function testOldPasskeysStayMarkedAfterTheLegacyIdIsRemoved(): void
    {
        $old = $this->credential();
        $old->setRpId('tt.example.com');
        $current = $this->credential();
        $current->setRpId('tt.example.org');
        $legacyOff = new PasskeyRpIds('tt.example.org', '', '');

        self::assertTrue($legacyOff->isOld($old));
        self::assertFalse($legacyOff->isOld($current));
        // Without a stored RP ID and without a legacy ID nothing tells them apart.
        self::assertFalse($legacyOff->isOld($this->credential()));
        self::assertTrue(new PasskeyRpIds('tt.example.org', 'tt.example.com', '')->isOld($this->credential()));
        // Whitespace around WEBAUTHN_RP_ID does not make a row old.
        self::assertFalse(new PasskeyRpIds(' tt.example.org ', '', '')->isOld($this->credential()));
    }

    private function credential(): WebauthnCredential
    {
        return new WebauthnCredential('id', 'public-key', [], 'none', EmptyTrustPath::create(), Uuid::fromString('00000000-0000-0000-0000-000000000000'), 'key', 'handle', 0);
    }
}
