<?php

/*
 * Copyright (c) 2026 Lufox Digital GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Entity;

use App\Repository\WebauthnCredentialRepository;
use Doctrine\ORM\Mapping as ORM;
use Webauthn\CredentialRecord;

/**
 * A registered passkey / WebAuthn credential (ADR-018 D3).
 *
 * All ceremony fields (credential id, public key, sign counter, transports,
 * AAGUID, trust path, backup/UV flags) are inherited from {@see CredentialRecord},
 * a Doctrine mapped-superclass the bundle registers automatically; this subclass
 * only adds the local surrogate id so the rows are addressable. The `userHandle`
 * column ties the credential to a {@see User} via that user's non-enumerable
 * webauthn_user_handle (never the integer PK). `rp_id` is the relying party ID
 * the passkey was registered for; null on rows that predate the column
 * ({@see \App\Service\Security\PasskeyRpIds::of()}).
 */
#[ORM\Entity(repositoryClass: WebauthnCredentialRepository::class)]
#[ORM\Table(name: 'webauthn_credentials')]
class WebauthnCredential extends CredentialRecord
{
    #[ORM\Id]
    #[ORM\GeneratedValue]
    #[ORM\Column(type: 'integer')]
    private ?int $id = null;

    #[ORM\Column(name: 'rp_id', type: 'string', length: 255, nullable: true)]
    private ?string $rpId = null;

    public function getId(): ?int
    {
        return $this->id;
    }

    /** The RP ID the passkey was registered for; null on rows older than the column. */
    public function getRpId(): ?string
    {
        return $this->rpId;
    }

    /** Records the RP ID: at registration, or for an older row at its next sign-in. */
    public function setRpId(?string $rpId): void
    {
        $this->rpId = $rpId;
    }
}
