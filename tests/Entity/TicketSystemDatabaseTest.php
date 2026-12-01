<?php

/*
 * Copyright (c) 2025-2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Entity;

use App\Entity\TicketSystem;
use App\Enum\TicketSystemType;
use Doctrine\ORM\EntityManagerInterface;
use Doctrine\ORM\Tools\SchemaTool;
use OpenSSLAsymmetricKey;
use RuntimeException;
use Symfony\Component\DependencyInjection\ContainerInterface;
use Tests\AbstractWebTestCase;

use function assert;
use function is_string;
use function openssl_pkey_export;
use function openssl_pkey_new;
use function strlen;

use const OPENSSL_KEYTYPE_RSA;

/**
 * ticket_systems.oauth_consumer_secret holds the RSA private key Jira Server
 * OAuth 1.0a signs with: a 2048-bit PKCS#8 PEM of about 1.7 kB (#1034).
 *
 * @internal
 *
 * @coversNothing
 */
final class TicketSystemDatabaseTest extends AbstractWebTestCase
{
    private EntityManagerInterface $entityManager;

    protected function setUp(): void
    {
        parent::setUp();
        if (!$this->serviceContainer instanceof ContainerInterface) {
            throw new RuntimeException('Service container not initialized');
        }
        $entityManager = $this->serviceContainer->get('doctrine.orm.entity_manager');
        assert($entityManager instanceof EntityManagerInterface);
        $this->entityManager = $entityManager;
    }

    /**
     * A schema built or diffed from the mapping must not shrink the column
     * below what the key needs: the mapped length has to equal the live
     * column and hold a real key.
     */
    public function testOauthConsumerSecretMappingMatchesColumnAndHoldsPrivateKey(): void
    {
        $mappedLength = $this->entityManager
            ->getClassMetadata(TicketSystem::class)
            ->getFieldMapping('oauthConsumerSecret')
            ->length;

        $columnLength = $this->entityManager->getConnection()->fetchOne(
            'SELECT CHARACTER_MAXIMUM_LENGTH FROM information_schema.COLUMNS'
            . ' WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = :table AND COLUMN_NAME = :column',
            ['table' => 'ticket_systems', 'column' => 'oauth_consumer_secret'],
        );

        self::assertIsNumeric($columnLength);
        self::assertSame((int) $columnLength, $mappedLength, 'ORM length must match the database column');
        self::assertGreaterThanOrEqual(strlen($this->generatePrivateKeyPem()), $mappedLength);
    }

    public function testTicketSystemMappingMatchesInstalledTable(): void
    {
        $connection = $this->entityManager->getConnection();
        $schemaManager = $connection->createSchemaManager();
        $installed = $schemaManager->introspectTableByUnquotedName('ticket_systems');
        $schema = new SchemaTool($this->entityManager)->getSchemaFromMetadata(
            $this->entityManager->getMetadataFactory()->getAllMetadata(),
        );
        $diff = $schemaManager->createComparator()->compareTables($installed, $schema->getTable('ticket_systems'));

        self::assertSame([], $connection->getDatabasePlatform()->getAlterTableSQL($diff));
    }

    public function testOauthConsumerSecretRoundTripsPrivateKeyPem(): void
    {
        $pem = $this->generatePrivateKeyPem();
        self::assertStringStartsWith('-----BEGIN PRIVATE KEY-----', $pem);
        self::assertGreaterThan(255, strlen($pem));

        $ticketSystem = new TicketSystem();
        $ticketSystem->setName('PEM Round Trip');
        $ticketSystem->setType(TicketSystemType::JIRA);
        $ticketSystem->setUrl('https://jira.example.com');
        $ticketSystem->setLogin('login');
        $ticketSystem->setPassword('password');
        $ticketSystem->setTicketUrl('https://jira.example.com/browse/%s');
        $ticketSystem->setOauthConsumerKey('consumer-key');
        $ticketSystem->setOauthConsumerSecret($pem);

        $this->entityManager->persist($ticketSystem);
        $this->entityManager->flush();
        $id = $ticketSystem->getId();
        $this->entityManager->clear();

        $reloaded = $this->entityManager->find(TicketSystem::class, $id);

        self::assertInstanceOf(TicketSystem::class, $reloaded);
        self::assertSame($pem, $reloaded->getOauthConsumerSecret());
    }

    /**
     * A throwaway key, generated per run: never a real one in the repository.
     */
    private function generatePrivateKeyPem(): string
    {
        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        if (!$key instanceof OpenSSLAsymmetricKey || !openssl_pkey_export($key, $pem) || !is_string($pem)) {
            throw new RuntimeException('Could not generate an RSA test key');
        }

        return $pem;
    }
}
