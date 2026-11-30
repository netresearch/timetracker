<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Mcp;

use App\Entity\Activity;
use App\Entity\Contract;
use App\Entity\Entry;
use App\Entity\TicketSystem;
use App\Enum\DeploymentType;
use App\Mcp\Tool\LogTimeTool;
use App\Mcp\Tool\SaveContractTool;
use App\Mcp\Tool\SaveTicketSystemTool;
use App\Mcp\Tool\UpdateEntryTool;
use Doctrine\ORM\EntityManagerInterface;
use Mcp\Exception\ToolCallException;
use Tests\AbstractWebTestCase;
use Tests\Traits\ActsAsApiTokenUser;

use function json_encode;

/**
 * An update through an MCP save tool changes only the fields the caller gives
 * (#1033). Before the fix both tools built their save DTO from the tool's own
 * parameters, so every field the caller omitted — and every field the tool does
 * not expose at all — took the DTO or parameter default and overwrote the
 * stored value.
 *
 * @internal
 */
final class SaveToolsPartialUpdateTest extends AbstractWebTestCase
{
    use ActsAsApiTokenUser;

    /**
     * The shape #1033 reports: a Jira Cloud system updated through MCP became a
     * Server system and lost its OAuth 2.0 client id and sync default activity —
     * three fields the tool has no parameter for. One case per field, so each
     * one can fail on its own.
     */
    public function testSaveTicketSystemUpdateKeepsTheCloudDeploymentType(): void
    {
        $stored = $this->updateCloudTicketSystemByNameOnly();

        self::assertSame('Cloud Jira Renamed', $stored->getName());
        self::assertSame(DeploymentType::CLOUD, $stored->getDeploymentType());
    }

    public function testSaveTicketSystemUpdateKeepsTheOauth2ClientId(): void
    {
        self::assertSame('client-123', $this->updateCloudTicketSystemByNameOnly()->getOauth2ClientId());
    }

    public function testSaveTicketSystemUpdateKeepsTheSyncDefaultActivity(): void
    {
        self::assertSame(1, $this->updateCloudTicketSystemByNameOnly()->getSyncDefaultActivity()?->getId());
    }

    public function testSaveTicketSystemUpdateKeepsTheStoredSecrets(): void
    {
        $stored = $this->updateCloudTicketSystemByNameOnly();

        self::assertSame('secret-456', $stored->getOauth2ClientSecret());
        self::assertSame('stored-password', $stored->getPassword());
        self::assertSame('stored-private-key', $stored->getPrivateKey());
        self::assertSame('stored-consumer-secret', $stored->getOauthConsumerSecret());
    }

    /**
     * The exposed optional parameters had the same flaw: omitting `url` or
     * `bookTime` on an update wrote '' and false over the stored values.
     */
    public function testSaveTicketSystemUpdateKeepsTheOmittedOptionalParameters(): void
    {
        $id = $this->storeCloudTicketSystem();
        $this->useToken(['ticketsystems:write']);

        self::getContainer()->get(SaveTicketSystemTool::class)->saveTicketSystem(name: 'Cloud Jira', type: 'JIRA', ticketSystemId: $id);

        $stored = $this->reloadTicketSystem($id);
        self::assertTrue($stored->getBookTime());
        self::assertSame('https://acme.atlassian.net', $stored->getUrl());
        self::assertSame('https://acme.atlassian.net/browse/%s', $stored->getTicketUrl());
        self::assertSame('svc-timetracker', $stored->getLogin());
    }

    public function testSaveTicketSystemUpdateChangesTheGivenParameters(): void
    {
        $id = $this->storeCloudTicketSystem();
        $this->useToken(['ticketsystems:write']);

        self::getContainer()->get(SaveTicketSystemTool::class)->saveTicketSystem(name: 'Cloud Jira', type: 'JIRA', url: 'https://other.atlassian.net', bookTime: false, login: '', ticketUrl: '', ticketSystemId: $id);

        $stored = $this->reloadTicketSystem($id);
        self::assertFalse($stored->getBookTime());
        self::assertSame('https://other.atlassian.net', $stored->getUrl());
        self::assertSame('', $stored->getTicketUrl());
        self::assertSame('', $stored->getLogin());
        self::assertSame(DeploymentType::CLOUD, $stored->getDeploymentType());
    }

    public function testSaveTicketSystemResponseCarriesNoSecret(): void
    {
        $id = $this->storeCloudTicketSystem();
        $this->useToken(['ticketsystems:write']);

        $result = self::getContainer()->get(SaveTicketSystemTool::class)->saveTicketSystem(name: 'Cloud Jira', type: 'JIRA', ticketSystemId: $id);

        self::assertIsArray($result['ticketsystem']);
        foreach (TicketSystem::SECRET_KEYS as $secretKey) {
            self::assertArrayNotHasKey($secretKey, $result['ticketsystem']);
        }
        $encoded = (string) json_encode($result);
        foreach (['secret-456', 'stored-password', 'stored-public-key', 'stored-private-key', 'stored-consumer-key', 'stored-consumer-secret'] as $secret) {
            self::assertStringNotContainsString($secret, $encoded);
        }
    }

    public function testSaveTicketSystemCreateStillAppliesTheDefaults(): void
    {
        $this->useToken(['ticketsystems:write']);

        $result = self::getContainer()->get(SaveTicketSystemTool::class)->saveTicketSystem(name: 'Fresh System', type: 'OTRS');

        self::assertIsArray($result['ticketsystem']);
        $id = $result['ticketsystem']['id'] ?? null;
        self::assertIsInt($id);
        $stored = $this->reloadTicketSystem($id);
        self::assertFalse($stored->getBookTime());
        self::assertSame('', $stored->getUrl());
        self::assertSame(DeploymentType::SERVER, $stored->getDeploymentType());
        self::assertNull($stored->getSyncDefaultActivity());
    }

    /**
     * Fixture contract 1 (user 'unittest') runs 2020-01-01 to 2020-01-31 with
     * 0/1/2/3/4/5/0 hours Sunday to Saturday. Before the fix an update that
     * named only the start reset every weekday to 8/0 and made the contract
     * open-ended.
     */
    public function testSaveContractUpdateKeepsTheOmittedHoursAndEnd(): void
    {
        $this->useToken(['contracts:write']);

        self::getContainer()->get(SaveContractTool::class)->saveContract(user: 'unittest', start: '2020-01-02', contractId: 1);

        $stored = $this->reloadContract(1);
        self::assertSame('2020-01-02', $stored->getStart()->format('Y-m-d'));
        self::assertSame('2020-01-31', $stored->getEnd()?->format('Y-m-d'));
        self::assertSame(
            [0.0, 1.0, 2.0, 3.0, 4.0, 5.0, 0.0],
            [$stored->getHours0(), $stored->getHours1(), $stored->getHours2(), $stored->getHours3(), $stored->getHours4(), $stored->getHours5(), $stored->getHours6()],
        );
    }

    public function testSaveContractUpdateChangesTheGivenFields(): void
    {
        $this->useToken(['contracts:write']);

        self::getContainer()->get(SaveContractTool::class)->saveContract(user: 'unittest', start: '2020-01-01', end: '', mondayHours: 6.5, contractId: 1);

        $stored = $this->reloadContract(1);
        self::assertNull($stored->getEnd());
        self::assertSame(
            [0.0, 6.5, 2.0, 3.0, 4.0, 5.0, 0.0],
            [$stored->getHours0(), $stored->getHours1(), $stored->getHours2(), $stored->getHours3(), $stored->getHours4(), $stored->getHours5(), $stored->getHours6()],
        );
    }

    public function testSaveContractCreateStillAppliesTheDefaults(): void
    {
        $this->useToken(['contracts:write']);

        $result = self::getContainer()->get(SaveContractTool::class)->saveContract(user: 'developer', start: '2030-01-01');

        self::assertIsArray($result['contract']);
        $id = $result['contract'][0] ?? null;
        self::assertIsInt($id);
        $stored = $this->reloadContract($id);
        self::assertNull($stored->getEnd());
        self::assertSame(
            [0.0, 8.0, 8.0, 8.0, 8.0, 8.0, 0.0],
            [$stored->getHours0(), $stored->getHours1(), $stored->getHours2(), $stored->getHours3(), $stored->getHours4(), $stored->getHours5(), $stored->getHours6()],
        );
    }

    public function testSaveTicketSystemUpdateRejectsAnUnknownId(): void
    {
        $this->useToken(['ticketsystems:write']);

        try {
            self::getContainer()->get(SaveTicketSystemTool::class)->saveTicketSystem(name: 'Ghost System', type: 'JIRA', ticketSystemId: 999999);
            self::fail('an unknown ticketSystemId must be refused');
        } catch (ToolCallException $toolCallException) {
            self::assertStringContainsString('999999', $toolCallException->getMessage());
        }
    }

    public function testSaveContractUpdateRejectsAnUnknownId(): void
    {
        $this->useToken(['contracts:write']);

        try {
            self::getContainer()->get(SaveContractTool::class)->saveContract(user: 'unittest', start: '2020-01-01', contractId: 999999);
            self::fail('an unknown contractId must be refused');
        } catch (ToolCallException $toolCallException) {
            self::assertStringContainsString('999999', $toolCallException->getMessage());
        }
    }

    /**
     * update_entry merges the stored entry into the save DTO but left out
     * `extTicket`, the external ticket key of an entry mirrored into the
     * internal Jira project. SaveEntryAction writes that field on every save, so
     * a partial update cleared the link to the external ticket.
     */
    public function testUpdateEntryKeepsTheExternalTicketOfAMirroredEntry(): void
    {
        $entryId = $this->storeMirroredEntry();
        $this->useToken(['entries:write']);

        self::getContainer()->get(UpdateEntryTool::class)->updateEntry(entryId: $entryId, description: 'changed');

        $entry = $this->reloadEntry($entryId);
        self::assertSame('changed', $entry->getDescription());
        self::assertSame('EXT-77', $entry->getInternalJiraTicketOriginalKey());
    }

    /**
     * A new ticket ends the mirror relation: the stored external key belongs to
     * the old ticket and must not survive the change.
     */
    public function testUpdateEntryDropsTheExternalTicketWhenTheTicketChanges(): void
    {
        $entryId = $this->storeMirroredEntry();
        $this->useToken(['entries:write']);

        self::getContainer()->get(UpdateEntryTool::class)->updateEntry(entryId: $entryId, ticket: 'SA-99');

        $entry = $this->reloadEntry($entryId);
        self::assertSame('SA-99', $entry->getTicket());
        self::assertNull($entry->getInternalJiraTicketOriginalKey());
    }

    /**
     * MCP clients often send every field back, the unchanged ticket included.
     * Repeating the current ticket is not a change and keeps the external key.
     */
    public function testUpdateEntryKeepsTheExternalTicketWhenTheSameTicketIsPassed(): void
    {
        $entryId = $this->storeMirroredEntry();
        $this->useToken(['entries:write']);

        self::getContainer()->get(UpdateEntryTool::class)->updateEntry(entryId: $entryId, ticket: ' sa-5 ', description: 'changed');

        $entry = $this->reloadEntry($entryId);
        self::assertSame('SA-5', $entry->getTicket());
        self::assertSame('EXT-77', $entry->getInternalJiraTicketOriginalKey());
    }

    private function storeMirroredEntry(): int
    {
        $this->useToken(['entries:write']);
        $created = self::getContainer()->get(LogTimeTool::class)->logTime(project: '1', activity: '1', ticket: 'SA-5', durationMinutes: 60, description: 'mirrored');
        self::assertIsArray($created['result'] ?? null);
        $entryId = $created['result']['id'] ?? null;
        self::assertIsInt($entryId);

        $manager = $this->entityManager();
        $entry = $manager->getRepository(Entry::class)->find($entryId);
        self::assertInstanceOf(Entry::class, $entry);
        $entry->setInternalJiraTicketOriginalKey('EXT-77');
        $manager->flush();
        $manager->clear();

        return $entryId;
    }

    private function reloadEntry(int $id): Entry
    {
        $manager = $this->entityManager();
        $manager->clear();
        $entry = $manager->getRepository(Entry::class)->find($id);
        self::assertInstanceOf(Entry::class, $entry);

        return $entry;
    }

    private function updateCloudTicketSystemByNameOnly(): TicketSystem
    {
        $id = $this->storeCloudTicketSystem();
        $this->useToken(['ticketsystems:write']);

        self::getContainer()->get(SaveTicketSystemTool::class)->saveTicketSystem(name: 'Cloud Jira Renamed', type: 'JIRA', ticketSystemId: $id);

        return $this->reloadTicketSystem($id);
    }

    private function storeCloudTicketSystem(): int
    {
        $manager = $this->entityManager();
        $activity = $manager->getRepository(Activity::class)->find(1);
        self::assertInstanceOf(Activity::class, $activity);

        $ticketSystem = new TicketSystem();
        $ticketSystem->setName('Cloud Jira')
            ->setType('JIRA')
            ->setBookTime(true)
            ->setUrl('https://acme.atlassian.net')
            ->setTicketUrl('https://acme.atlassian.net/browse/%s')
            ->setLogin('svc-timetracker')
            ->setPassword('stored-password')
            ->setPublicKey('stored-public-key')
            ->setPrivateKey('stored-private-key')
            ->setOauthConsumerKey('stored-consumer-key')
            ->setOauthConsumerSecret('stored-consumer-secret')
            ->setDeploymentType(DeploymentType::CLOUD)
            ->setOauth2ClientId('client-123')
            ->setOauth2ClientSecret('secret-456')
            ->setSyncDefaultActivity($activity);
        $manager->persist($ticketSystem);
        $manager->flush();
        $id = $ticketSystem->getId();
        self::assertIsInt($id);
        // Detach, so the tool loads the row the way a real MCP request does.
        $manager->clear();

        return $id;
    }

    private function reloadTicketSystem(int $id): TicketSystem
    {
        $manager = $this->entityManager();
        $manager->clear();
        $ticketSystem = $manager->getRepository(TicketSystem::class)->find($id);
        self::assertInstanceOf(TicketSystem::class, $ticketSystem);

        return $ticketSystem;
    }

    private function reloadContract(int $id): Contract
    {
        $manager = $this->entityManager();
        $manager->clear();
        $contract = $manager->getRepository(Contract::class)->find($id);
        self::assertInstanceOf(Contract::class, $contract);

        return $contract;
    }

    private function entityManager(): EntityManagerInterface
    {
        $manager = self::getContainer()->get('doctrine')->getManager();
        self::assertInstanceOf(EntityManagerInterface::class, $manager);

        return $manager;
    }
}
