<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261201_NullableTicketUrl extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Allow a missing ticket URL on installations with a NOT NULL column';
    }

    public function up(Schema $schema): void
    {
        if ($schema->getTable('ticket_systems')->getColumn('ticketurl')->getNotnull()) {
            $this->addSql('ALTER TABLE ticket_systems MODIFY ticketurl VARCHAR(255) DEFAULT NULL');
        }
    }

    public function down(Schema $schema): void
    {
        $this->throwIrreversibleMigrationException('Legacy installations already allowed NULL ticket URLs.');
    }
}
