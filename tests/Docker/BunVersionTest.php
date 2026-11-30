<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Docker;

use PHPUnit\Framework\Attributes\CoversNothing;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

use function file_get_contents;
use function is_array;
use function is_string;
use function preg_match;
use function str_starts_with;

/**
 * The image build and CI must use the same bun. Renovate re-locks
 * frontend/bun.lock with a current bun, and bun 1.3 cannot read the
 * lockfileVersion 2 that bun 1.4 writes: with BUN_IMAGE left on 1.3.14 the
 * image build failed on every lock-file maintenance PR (#1018).
 *
 * @internal
 */
#[CoversNothing]
final class BunVersionTest extends TestCase
{
    private const string ROOT = __DIR__ . '/../..';

    public function testImageBuildUsesTheBunVersionCiInstalls(): void
    {
        self::assertSame($this->ciBunVersion(), $this->bakeBunVersion());
    }

    private function bakeBunVersion(): string
    {
        $bake = file_get_contents(self::ROOT . '/docker-bake.hcl');
        self::assertIsString($bake);
        self::assertSame(1, preg_match('/^variable "BUN_IMAGE" \{\s*default\s*=\s*"oven\/bun:([^@"]+)@/m', $bake, $match), 'BUN_IMAGE is not an oven/bun image pinned by tag and digest');

        return $match[1];
    }

    private function ciBunVersion(): string
    {
        $workflow = Yaml::parseFile(self::ROOT . '/.github/workflows/ci.yml');
        self::assertIsArray($workflow);
        self::assertIsArray($workflow['jobs'] ?? null);

        foreach ($workflow['jobs'] as $job) {
            if (!is_array($job) || !is_array($job['steps'] ?? null)) {
                continue;
            }

            foreach ($job['steps'] as $step) {
                if (!is_array($step) || !is_string($step['uses'] ?? null) || !str_starts_with($step['uses'], 'oven-sh/setup-bun@')) {
                    continue;
                }

                $with = $step['with'] ?? null;
                self::assertIsArray($with, 'setup-bun has no with: block');
                $version = $with['bun-version'] ?? null;
                self::assertIsString($version, 'setup-bun has no pinned bun-version');

                return $version;
            }
        }

        self::fail('No oven-sh/setup-bun step in .github/workflows/ci.yml');
    }
}
