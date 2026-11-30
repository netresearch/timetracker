<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Mcp\Tool;

use App\Controller\Admin\SaveContractAction;
use App\Dto\ContractSaveDto;
use App\Entity\Contract;
use App\Mcp\AdminEntityResolver;
use App\Mcp\DecodesActionResponse;
use App\Mcp\ScopeGuard;
use App\Repository\ContractRepository;
use Mcp\Capability\Attribute\McpTool;
use Mcp\Capability\Attribute\Schema;
use Mcp\Exception\ToolCallException;
use Mcp\Schema\ToolAnnotations;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Validator\Validator\ValidatorInterface;

use function count;
use function is_numeric;
use function sprintf;

/**
 * MCP admin tool: create or update an employment contract (ADR-022 Phase 4).
 * Both gates: ROLE_ADMIN and contracts:write.
 *
 * An update changes only what the caller passes (#1033): the end date and every
 * weekday left out keep their stored values instead of the create defaults.
 */
final readonly class SaveContractTool
{
    use DecodesActionResponse;

    public function __construct(
        private ScopeGuard $scopeGuard,
        private SaveContractAction $saveContractAction,
        private AdminEntityResolver $resolver,
        private ContractRepository $contractRepository,
        private ValidatorInterface $validator,
    ) {
    }

    /**
     * Create a contract (omit `contractId`) or update one (pass `contractId`)
     * for a user, with the daily target hours per weekday. `end` empty means an
     * open-ended contract. On an update, the end date and every weekday left out
     * keep their stored values; on create they default to open-ended and 8 hours
     * Monday to Friday. Requires an administrator account and the
     * contracts:write scope.
     *
     * @throws ToolCallException on a validation failure, unknown user or unknown contractId
     *
     * @return array<array-key, mixed> the saved contract id
     */
    #[McpTool(name: 'save_contract', description: 'Create or update an employment contract (admin only).', annotations: new ToolAnnotations(title: 'Create or update a contract', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false))]
    public function saveContract(
        #[Schema(description: 'User: username or numeric id.')]
        string $user,
        #[Schema(description: 'Start date YYYY-MM-DD.')]
        string $start,
        #[Schema(description: 'End date YYYY-MM-DD; empty for open-ended. On an update, omit to keep the stored end date.')]
        ?string $end = null,
        #[Schema(description: 'Target hours on Monday. On an update, omit to keep the stored value; on create, omitted means 8.')]
        ?float $mondayHours = null,
        #[Schema(description: 'Target hours on Tuesday. On an update, omit to keep the stored value; on create, omitted means 8.')]
        ?float $tuesdayHours = null,
        #[Schema(description: 'Target hours on Wednesday. On an update, omit to keep the stored value; on create, omitted means 8.')]
        ?float $wednesdayHours = null,
        #[Schema(description: 'Target hours on Thursday. On an update, omit to keep the stored value; on create, omitted means 8.')]
        ?float $thursdayHours = null,
        #[Schema(description: 'Target hours on Friday. On an update, omit to keep the stored value; on create, omitted means 8.')]
        ?float $fridayHours = null,
        #[Schema(description: 'Target hours on Saturday. On an update, omit to keep the stored value; on create, omitted means 0.')]
        ?float $saturdayHours = null,
        #[Schema(description: 'Target hours on Sunday. On an update, omit to keep the stored value; on create, omitted means 0.')]
        ?float $sundayHours = null,
        #[Schema(description: 'Existing contract id to update; omit to create.', minimum: 1)]
        ?int $contractId = null,
    ): array {
        $this->scopeGuard->requireAdminScope('contracts:write');

        $stored = null;
        if (null !== $contractId) {
            $stored = $this->contractRepository->find($contractId);
            if (!$stored instanceof Contract) {
                throw new ToolCallException(sprintf('No contract with id %d — use list_contracts to see valid ids.', $contractId));
            }
        }

        $end ??= $stored?->getEnd()?->format('Y-m-d') ?? '';

        // ContractSaveDto weekday convention: hours_0 = Sunday … hours_6 = Saturday.
        $dto = new ContractSaveDto(
            id: $contractId ?? 0,
            user_id: (int) $this->resolver->user($user)->getId(),
            start: $start,
            end: '' !== $end ? $end : null,
            hours_0: $sundayHours ?? $this->storedHours($stored?->getHours0(), 0.0),
            hours_1: $mondayHours ?? $this->storedHours($stored?->getHours1(), 8.0),
            hours_2: $tuesdayHours ?? $this->storedHours($stored?->getHours2(), 8.0),
            hours_3: $wednesdayHours ?? $this->storedHours($stored?->getHours3(), 8.0),
            hours_4: $thursdayHours ?? $this->storedHours($stored?->getHours4(), 8.0),
            hours_5: $fridayHours ?? $this->storedHours($stored?->getHours5(), 8.0),
            hours_6: $saturdayHours ?? $this->storedHours($stored?->getHours6(), 0.0),
        );
        $this->assertValid($dto);

        $response = ($this->saveContractAction)($dto);
        $body = $this->decodeBody($response);
        if ($response->getStatusCode() >= Response::HTTP_BAD_REQUEST) {
            throw new ToolCallException($this->errorMessageFromResponse($response, 'Failed to save the contract.'));
        }

        return ['contract' => $body];
    }

    /**
     * The stored weekday hours of the contract being updated, or the create
     * default when there is none.
     */
    private function storedHours(mixed $stored, float $default): float
    {
        return is_numeric($stored) ? (float) $stored : $default;
    }

    private function assertValid(object $dto): void
    {
        $violations = $this->validator->validate($dto);
        if (count($violations) > 0) {
            throw new ToolCallException((string) $violations->get(0)->getMessage());
        }
    }
}
