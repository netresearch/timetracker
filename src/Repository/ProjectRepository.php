<?php

/*
 * Copyright (c) 2025-2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace App\Repository;

use App\Entity\Project;
use App\Entity\TicketSystem;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;
use Doctrine\Persistence\ManagerRegistry;

use function assert;
use function count;
use function is_array;

/**
 * @extends ServiceEntityRepository<Project>
 */
class ProjectRepository extends ServiceEntityRepository
{
    use LastActivityTrait;

    public function __construct(ManagerRegistry $managerRegistry)
    {
        parent::__construct($managerRegistry, Project::class);
    }

    /**
     * Priority 2: Add explicit type-safe repository method for mixed type handling.
     */
    public function findOneById(int $id): ?Project
    {
        $result = $this->find($id);

        return $result instanceof Project ? $result : null;
    }

    /**
     * @return array<int, array{project: array<string, mixed>}>
     */
    public function getProjectsByUser(int $userId, int $customerId = 0): array
    {
        $queryBuilder = $this->createQueryBuilder('project')
            ->where('customer.global = 1 OR user.id = :userId')
            ->setParameter('userId', $userId);

        if ($customerId > 0) {
            $queryBuilder->andWhere('project.global = 1 OR customer.id = :customerId')
                ->setParameter('customerId', $customerId);
        }

        /** @var Project[] $result */
        $result = $queryBuilder->leftJoin('project.customer', 'customer')
            ->leftJoin('customer.teams', 'team')
            ->leftJoin('team.users', 'user')
            ->getQuery()
            ->execute();

        $data = [];
        foreach ($result as $project) {
            if ($project instanceof Project) {
                $data[] = ['project' => $project->toArray()];
            }
        }

        return $data;
    }

    /**
     * @return list<Project>
     */
    public function findByCustomer(int $customerId = 0): array
    {
        $result = $this->createQueryBuilder('project')
            ->where('project.global = 1 OR customer.id = :customerId')
            ->setParameter('customerId', $customerId)
            ->leftJoin('project.customer', 'customer')
            ->leftJoin('customer.teams', 'team')
            ->leftJoin('team.users', 'user')
            ->getQuery()
            ->getResult();

        assert(is_array($result));
        // All results are Project entities due to the repository context
        assert(array_is_list($result) || 0 === count($result));
        /** @var list<Project> $result */

        return $result;
    }

    /**
     * @return array<int, array{id: int, name: string, customerId: int, customerName: string}>
     */
    public function getAllProjectsForAdmin(): array
    {
        // addSelect hydrates the joined customer: getName() below would otherwise
        // initialize one customer proxy per project (N+1 lazy loads).
        $queryBuilder = $this->createQueryBuilder('p')
            ->leftJoin('p.customer', 'c')
            ->addSelect('c')
            ->orderBy('p.name', 'ASC');

        /** @var Project[] $projects */
        $projects = $queryBuilder->getQuery()->execute();

        $data = [];
        foreach ($projects as $project) {
            $customer = $project->getCustomer();
            $data[] = [
                'id' => (int) ($project->getId() ?? 0),
                'name' => (string) ($project->getName() ?? ''),
                'customerId' => null !== $customer ? (int) $customer->getId() : 0,
                'customerName' => null !== $customer ? (string) $customer->getName() : '',
            ];
        }

        return $data;
    }

    /**
     * One or more Jira project keys (a letter, then letters or digits), separated
     * by commas with optional spaces around them: the format SaveEntryAction and
     * TicketProjectResolver split again with explode(',') and trim().
     */
    public function isValidJiraPrefix(string $jiraId): int
    {
        return (int) preg_match('/^[A-Z][A-Z0-9]*(?: *, *[A-Z][A-Z0-9]*)*$/D', $jiraId);
    }

    /**
     * The project claiming exactly $jiraId on $ticketSystem, if any — the
     * idempotency key for the ADR-026 project import: a confirmed prefix that a
     * project already owns is linked, not duplicated.
     */
    public function findOneByJiraIdAndTicketSystem(string $jiraId, TicketSystem $ticketSystem): ?Project
    {
        $result = $this->findOneBy(['jiraId' => $jiraId, 'ticketSystem' => $ticketSystem]);

        return $result instanceof Project ? $result : null;
    }

    /**
     * The subset of $jiraIds a project already claims on $ticketSystem — the
     * prefixes to drop from the ADR-026 P1 project-import review because they
     * now resolve. One query for the whole batch; empty in, empty out.
     *
     * @param list<string> $jiraIds
     *
     * @return list<string>
     */
    public function findOwnedJiraIds(array $jiraIds, TicketSystem $ticketSystem): array
    {
        if ([] === $jiraIds) {
            return [];
        }

        /** @var list<string> */
        return $this->createQueryBuilder('p')
            ->select('DISTINCT p.jiraId')
            ->where('p.ticketSystem = :ticketSystem')
            ->andWhere('p.jiraId IN (:jiraIds)')
            ->setParameter('ticketSystem', $ticketSystem)
            ->setParameter('jiraIds', $jiraIds)
            ->getQuery()
            ->getSingleColumnResult();
    }

    /**
     * All projects booking on the given ticket system (ADR-023 import: ticket→project resolution).
     *
     * @return list<Project>
     */
    public function findByTicketSystem(TicketSystem $ticketSystem): array
    {
        /** @var list<Project> */
        return $this->createQueryBuilder('p')
            ->where('p.ticketSystem = :ticketSystem')
            ->setParameter('ticketSystem', $ticketSystem)
            ->getQuery()
            ->getResult();
    }
}
