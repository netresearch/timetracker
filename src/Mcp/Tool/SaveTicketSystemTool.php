<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Mcp\Tool;

use App\Controller\Admin\SaveTicketSystemAction;
use App\Dto\TicketSystemSaveDto;
use App\Entity\TicketSystem;
use App\Enum\DeploymentType;
use App\Mcp\AdminEntityResolver;
use App\Mcp\DecodesActionResponse;
use App\Mcp\ScopeGuard;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Exception\ToolCallException;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Validator\Validator\ValidatorInterface;

use function count;

/**
 * MCP admin tool: create or update a ticket system (ADR-022 Phase 4). Both
 * gates: ROLE_ADMIN and ticketsystems:write. Credentials are write-only (never
 * returned; the response uses the entity's safe array).
 *
 * An update changes only what the caller passes (#1033): every optional
 * parameter left out, and every field the tool has no parameter for (deployment
 * type, OAuth 2.0 client id, sync default activity), keeps its stored value.
 * Stored secrets are never read into the DTO: SaveTicketSystemAction already
 * treats a blank credential on an update as "keep".
 */
final readonly class SaveTicketSystemTool
{
    use DecodesActionResponse;

    public function __construct(
        private ScopeGuard $scopeGuard,
        private SaveTicketSystemAction $saveTicketSystemAction,
        private AdminEntityResolver $resolver,
        private ValidatorInterface $validator,
    ) {
    }

    /**
     * Create a ticket system (omit `ticketSystemId`) or update one (pass it).
     * On an update every optional parameter left out keeps its stored value, as
     * do the settings this tool has no parameter for. `login`/`password` are
     * optional integration credentials (stored, never read back). Requires an
     * administrator account and the ticketsystems:write scope.
     *
     * @throws ToolCallException on a validation failure or an unknown ticketSystemId
     *
     * @return array<array-key, mixed> the saved ticket system (no credentials)
     */
    #[McpTool(name: 'save_ticketsystem', description: 'Create or update a ticket system (admin only).', annotations: new ToolAnnotations(title: 'Create or update a ticket system', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false))]
    public function saveTicketSystem(
        #[Schema(description: 'Ticket-system name.')]
        string $name,
        #[Schema(description: 'Type, e.g. "JIRA" or "OTRS".')]
        string $type,
        #[Schema(description: 'Base URL, e.g. "https://jira.example.com". On an update, omit to keep the stored value.')]
        ?string $url = null,
        #[Schema(description: 'Whether worklogs are booked to this system. On an update, omit to keep the stored value; on create, omitted means false.')]
        ?bool $bookTime = null,
        #[Schema(description: 'Integration login (optional). On an update, omit to keep the stored value.')]
        ?string $login = null,
        #[Schema(description: 'Integration password (optional; write-only). Empty or omitted keeps the stored password on an update.')]
        string $password = '',
        #[Schema(description: 'Ticket URL template (optional). On an update, omit to keep the stored value.')]
        ?string $ticketUrl = null,
        #[Schema(description: 'Existing ticket-system id to update; omit to create.', minimum: 1)]
        ?int $ticketSystemId = null,
    ): array {
        $this->scopeGuard->requireAdminScope('ticketsystems:write');

        $stored = null !== $ticketSystemId ? $this->resolver->ticketSystem((string) $ticketSystemId) : null;

        $dto = new TicketSystemSaveDto(
            id: $ticketSystemId,
            name: $name,
            type: $type,
            bookTime: $bookTime ?? $stored?->getBookTime() ?? false,
            url: $url ?? $stored?->getUrl() ?? '',
            login: $login ?? $stored?->getLogin() ?? '',
            password: $password,
            ticketUrl: $ticketUrl ?? $stored?->getTicketUrl() ?? '',
            deploymentType: $stored instanceof TicketSystem ? $stored->getDeploymentTypeRaw() : DeploymentType::SERVER->value,
            oauth2ClientId: $stored?->getOauth2ClientId(),
            syncDefaultActivityId: $stored?->getSyncDefaultActivity()?->getId(),
        );
        $this->assertValid($dto);

        $response = ($this->saveTicketSystemAction)($dto);
        $body = $this->decodeBody($response);
        if ($response->getStatusCode() >= Response::HTTP_BAD_REQUEST) {
            throw new ToolCallException($this->errorMessageFromResponse($response, 'Failed to save the ticket system.'));
        }

        return ['ticketsystem' => $body];
    }

    private function assertValid(object $dto): void
    {
        $violations = $this->validator->validate($dto);
        if (count($violations) > 0) {
            throw new ToolCallException((string) $violations->get(0)->getMessage());
        }
    }
}
