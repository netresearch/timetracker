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
 * The Jira prefix of a project: one or more Jira project keys, like the
 * controller check and the ticket matching when booking expect them.
 *
 * @internal
 *
 * @coversNothing
 */
final class SaveProjectJiraPrefixTest extends AbstractWebTestCase
{
    /** @return iterable<string, array{string, string, string}> */
    public static function validPrefixes(): iterable
    {
        yield 'key with digits' => ['Prefix digits', 'ABC880', 'ABC880'];
        yield 'list of keys' => ['Prefix list', 'ABC,ABCDEV', 'ABC,ABCDEV'];
        yield 'list with spaces' => ['Prefix spaced list', 'CST, IT, MO', 'CST, IT, MO'];
        yield 'lower case is stored upper-cased' => ['Prefix lower', 'abc2', 'ABC2'];
    }

    #[DataProvider('validPrefixes')]
    public function testNewProjectAcceptsJiraKeys(string $name, string $prefix, string $stored): void
    {
        $this->logInSession('unittest');
        $this->client->jsonRequest('POST', '/project/save', [
            'id' => 0,
            'customer' => 1,
            'name' => $name,
            'active' => true,
            'global' => false,
            'jiraId' => $prefix,
        ]);

        $this->assertStatusCode(200);
        $response = $this->getJsonResponse($this->client->getResponse());
        self::assertSame($stored, $response[3]);
    }

    /** @return iterable<string, array{string}> */
    public static function invalidPrefixes(): iterable
    {
        yield 'leading digit' => ['1ABC'];
        yield 'hyphen' => ['ABC-1'];
        yield 'semicolon as separator' => ['ABC;DEF'];
        // Booking splits the prefix at commas only, ABC DEF would match no ticket
        yield 'space as separator' => ['ABC DEF'];
        yield 'trailing comma' => ['ABC,'];
        yield 'empty list item' => ['ABC,,DEF'];
    }

    #[DataProvider('invalidPrefixes')]
    public function testNewProjectRejectsOtherPrefixes(string $prefix): void
    {
        $this->logInSession('unittest');
        $this->client->jsonRequest('POST', '/project/save', [
            'id' => 0,
            'customer' => 1,
            'name' => 'Prefix invalid',
            'active' => true,
            'global' => false,
            'jiraId' => $prefix,
        ]);

        $this->assertStatusCode(422);
        self::assertSame(
            [
                'error' => 'Unprocessable entity',
                'message' => 'jiraId: Das Jira-Präfix muss aus einem oder mehreren Jira-Projektschlüsseln bestehen (ein Buchstabe, dann Buchstaben oder Ziffern), getrennt durch Kommas.',
            ],
            $this->getJsonResponse($this->client->getResponse()),
        );
    }
}
