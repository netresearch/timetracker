<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller;

use PHPUnit\Framework\Attributes\DataProvider;
use Tests\AbstractWebTestCase;

/**
 * @internal
 *
 * @coversNothing
 */
final class SaveTicketSystemLengthTest extends AbstractWebTestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function invalidNames(): iterable
    {
        yield 'too short' => ['ab', 'Bitte gib einen gültigen Namen für das Ticketsystem mit mindestens 3 Zeichen ein.'];
        yield 'too long' => [str_repeat('a', 32), 'Diese Zeichenkette ist zu lang. Sie sollte höchstens 31 Zeichen haben.'];
    }

    #[DataProvider('invalidNames')]
    public function testInvalidNameReturnsTranslatedLimit(string $name, string $message): void
    {
        $this->logInSession('unittest');
        $this->client->jsonRequest('POST', '/ticketsystem/save', ['name' => $name, 'type' => 'JIRA']);

        $this->assertStatusCode(422);
        self::assertSame(
            ['error' => 'Unprocessable entity', 'message' => 'name: ' . $message],
            $this->getJsonResponse($this->client->getResponse()),
        );
    }

    /**
     * @return iterable<string, array{string, string}>
     */
    public static function fieldLimits(): iterable
    {
        foreach ([
            'name' => 31,
            'type' => 15,
            'url' => 255,
            'login' => 63,
            'password' => 63,
            'ticketUrl' => 255,
            'oauthConsumerKey' => 100,
            'oauthConsumerSecret' => 4000,
            'deploymentType' => 15,
            'oauth2ClientId' => 255,
            'oauth2ClientSecret' => 255,
        ] as $field => $characters) {
            yield $field => [$field, str_repeat('é', $characters)];
        }

        // A TEXT column holds 65,535 bytes, including when a key is UTF-8.
        foreach (['publicKey', 'privateKey'] as $field) {
            yield $field => [$field, str_repeat('é', 32767) . 'x'];
        }
    }

    #[DataProvider('fieldLimits')]
    public function testSaveAtAndBeyondColumnLimit(string $field, string $atLimit): void
    {
        $this->logInSession('unittest');
        $payload = ['id' => 1, 'name' => 'Length test', 'type' => 'JIRA'];
        $payload[$field] = $atLimit;
        $this->client->jsonRequest('POST', '/ticketsystem/save', $payload);
        $this->assertStatusCode(200);

        $payload[$field] .= 'x';
        $this->client->jsonRequest('POST', '/ticketsystem/save', $payload);
        $this->assertStatusCode(422);
    }
}
