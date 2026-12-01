<?php

/*
 * Copyright (c) 2025-2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Dto;

use App\Entity\TicketSystem;
use App\Validator\Constraints\UniqueTicketSystemName;
use Symfony\Component\ObjectMapper\Attribute\Map;
use Symfony\Component\Validator\Constraints as Assert;

#[Map(target: TicketSystem::class)]
final readonly class TicketSystemSaveDto
{
    /**
     * Stored credentials an admin may remove explicitly. A blank field keeps
     * the stored value (the list never ships secrets, so the edit form opens
     * them blank); clearing therefore needs its own, explicit request.
     */
    public const array CLEARABLE_SECRETS = [
        'password',
        'publicKey',
        'privateKey',
        'oauthConsumerKey',
        'oauthConsumerSecret',
        'oauth2ClientSecret',
    ];

    /**
     * @param list<string> $clearSecrets names from CLEARABLE_SECRETS whose stored value is removed when the field is submitted blank
     */
    public function __construct(
        #[Map(if: false)]
        public ?int $id = null,
        #[Assert\NotBlank(message: 'Please provide a valid ticket system name with at least 3 letters.')]
        #[Assert\Length(min: 3, max: 31, minMessage: 'Please provide a valid ticket system name with at least 3 letters.')]
        #[UniqueTicketSystemName]
        public string $name = '',
        #[Assert\Length(max: 15)]
        public string $type = '',
        public bool $bookTime = false,
        #[Assert\Length(max: 255)]
        public string $url = '',
        #[Assert\Length(max: 63)]
        public string $login = '',
        #[Assert\Length(max: 63)]
        public string $password = '',
        #[Assert\Length(max: 65535, countUnit: Assert\Length::COUNT_BYTES, maxMessage: 'This value must be {{ limit }} bytes or less.')]
        public string $publicKey = '',
        #[Assert\Length(max: 65535, countUnit: Assert\Length::COUNT_BYTES, maxMessage: 'This value must be {{ limit }} bytes or less.')]
        public string $privateKey = '',
        #[Assert\Length(max: 255)]
        public string $ticketUrl = '',
        #[Assert\Length(max: 100)]
        public ?string $oauthConsumerKey = null,
        #[Assert\Length(max: 4000)]
        public ?string $oauthConsumerSecret = null,
        #[Assert\Length(max: 15)]
        public string $deploymentType = 'SERVER',
        #[Assert\Length(max: 255)]
        public ?string $oauth2ClientId = null,
        #[Assert\Length(max: 255)]
        public ?string $oauth2ClientSecret = null,
        #[Map(if: false)]
        public ?int $syncDefaultActivityId = null,
        #[Map(if: false)]
        #[Assert\All([new Assert\Choice(choices: self::CLEARABLE_SECRETS)])]
        public array $clearSecrets = [],
    ) {
    }
}
