<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller\Admin;

use App\Entity\Activity;
use App\Entity\Contract;
use App\Entity\Customer;
use App\Entity\Preset;
use App\Entity\Project;
use App\Entity\Team;
use App\Entity\TicketSystem;
use App\Entity\User;
use Doctrine\Bundle\DoctrineBundle\Registry;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpFoundation\Request;
use Tests\AbstractWebTestCase;

/**
 * The SolidJS admin forms create a record by sending `id: 0`
 * (`toPayload(toForm(null))` in frontend/src/admin/entities.ts). Every admin
 * save endpoint must read that as "create", never as "look up id 0" (#1023:
 * /ticketsystem/save answered 404 "No entry for id." for every new system).
 *
 * The payloads below are what the UI posts for a new row (every form field,
 * unset relations as 0), as JSON. The Personio config is covered in
 * PersonioConfigCrudTest; holidays carry no id.
 *
 * @internal
 *
 * @coversNothing
 */
final class AdminCreateWithZeroIdTest extends AbstractWebTestCase
{
    /**
     * @param class-string         $entityClass
     * @param array<string, mixed> $payload
     */
    #[DataProvider('provideCreatePayloads')]
    public function testZeroIdCreatesANewRecord(string $uri, string $entityClass, array $payload): void
    {
        $this->logInSession('unittest');
        $before = $this->countRows($entityClass);

        $this->client->request(
            Request::METHOD_POST,
            $uri,
            [],
            [],
            ['CONTENT_TYPE' => 'application/json', 'HTTP_ACCEPT' => 'application/json'],
            (string) json_encode($payload),
        );

        self::assertSame(200, $this->client->getResponse()->getStatusCode(), (string) $this->client->getResponse()->getContent());
        self::assertSame($before + 1, $this->countRows($entityClass));
    }

    /**
     * @return iterable<string, array{string, class-string, array<string, mixed>}>
     */
    public static function provideCreatePayloads(): iterable
    {
        yield 'ticket system' => ['/ticketsystem/save', TicketSystem::class, [
            'id' => 0,
            'name' => 'Zero Id Ticket System',
            'type' => 'JIRA',
            'bookTime' => false,
            'url' => 'https://jira.example.test',
            'ticketUrl' => '',
            'login' => '',
            'password' => '',
            'publicKey' => '',
            'privateKey' => '',
            'oauthConsumerKey' => '',
            'oauthConsumerSecret' => '',
            'deploymentType' => 'SERVER',
            'oauth2ClientId' => '',
            'oauth2ClientSecret' => '',
            'syncDefaultActivityId' => null,
        ]];

        yield 'customer' => ['/customer/save', Customer::class, [
            'id' => 0,
            'name' => 'Zero Id Customer',
            'active' => true,
            'global' => false,
            'teams' => [1],
        ]];

        yield 'project' => ['/project/save', Project::class, [
            'id' => 0,
            'name' => 'Zero Id Project',
            'customer' => 1,
            'ticket_system' => 0,
            'jiraId' => '',
            'jiraTicket' => '',
            'additionalInformationFromExternal' => false,
            'active' => true,
            'global' => false,
            'project_lead' => 0,
            'technical_lead' => 0,
            'offer' => '',
            'cost_center' => '',
            'billing' => 0,
            'estimation' => '',
            'internalJiraProjectKey' => '',
            'internalJiraTicketSystem' => '',
            'invoice' => '',
            'internalReference' => '',
            'externalReference' => '',
        ]];

        yield 'user' => ['/user/save', User::class, [
            'id' => 0,
            'username' => 'zero.id.user',
            'abbr' => 'ZIU',
            'locale' => 'de',
            'type' => 'DEV',
            'active' => true,
            'password' => '',
            'authSource' => 'ldap',
            'teams' => [1],
        ]];

        yield 'team' => ['/team/save', Team::class, [
            'id' => 0,
            'name' => 'Zero Id Team',
            'lead_user_id' => 1,
        ]];

        yield 'activity' => ['/activity/save', Activity::class, [
            'id' => 0,
            'name' => 'Zero Id Activity',
            'needsTicket' => false,
            'factor' => 1,
        ]];

        yield 'preset' => ['/preset/save', Preset::class, [
            'id' => 0,
            'name' => 'Zero Id Preset',
            'customer' => 1,
            'project' => 1,
            'activity' => 1,
            'description' => '',
        ]];

        yield 'contract' => ['/contract/save', Contract::class, [
            'id' => 0,
            'user_id' => 2,
            'start' => '2030-01-01',
            'end' => '',
            'hours_1' => 8,
            'hours_2' => 8,
            'hours_3' => 8,
            'hours_4' => 8,
            'hours_5' => 8,
            'hours_6' => 0,
            'hours_0' => 0,
        ]];
    }

    /**
     * @param class-string $entityClass
     */
    private function countRows(string $entityClass): int
    {
        /** @var Registry $doctrine */
        $doctrine = $this->client->getContainer()->get('doctrine');
        $em = $doctrine->getManager();
        $em->clear();

        return $em->getRepository($entityClass)->count([]);
    }
}
