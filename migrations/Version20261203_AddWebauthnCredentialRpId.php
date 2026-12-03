<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Add `webauthn_credentials.rp_id` (ADR-018 D3).
 *
 * The relying party ID a passkey was registered for. Existing rows stay null:
 * they were registered for the RP ID configured before, which
 * WEBAUTHN_LEGACY_RP_ID names after a move to a new host.
 */
final class Version20261203_AddWebauthnCredentialRpId extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Add webauthn_credentials.rp_id, the relying party ID of each passkey';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE webauthn_credentials ADD COLUMN IF NOT EXISTS rp_id VARCHAR(255) DEFAULT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE webauthn_credentials DROP COLUMN IF EXISTS rp_id');
    }
}
