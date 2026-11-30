<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Docker;

use PHPUnit\Framework\Attributes\CoversNothing;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Yaml\Yaml;

use function array_keys;
use function array_map;
use function file_get_contents;
use function ksort;
use function preg_match;
use function preg_match_all;
use function preg_quote;
use function preg_replace_callback;
use function sort;

/**
 * The dev and tools images are built locally and never published (#1020).
 * Compose builds them when they are missing, from the same Dockerfile stage,
 * build arguments and image name as the docker-bake.hcl target.
 *
 * @internal
 */
#[CoversNothing]
final class LocalImageTest extends TestCase
{
    private const string ROOT = __DIR__ . '/../..';

    /**
     * @return iterable<string, array{string}>
     */
    public static function localImages(): iterable
    {
        yield 'app-dev' => ['app-dev'];
        yield 'app-tools' => ['app-tools'];
    }

    #[DataProvider('localImages')]
    public function testComposeNamesTheImageTheBakeTargetBuilds(string $service): void
    {
        $image = $this->composeService($service)['image'] ?? null;
        self::assertIsString($image);

        self::assertSame([$image], $this->bakeTags($service));
    }

    #[DataProvider('localImages')]
    public function testComposeBuildsAMissingImageInsteadOfPullingIt(string $service): void
    {
        $definition = $this->composeService($service);

        self::assertSame('missing', $definition['pull_policy'] ?? null);
        $build = $definition['build'] ?? null;
        self::assertIsArray($build, $service . ' has no build section, so compose can only pull it');
        self::assertSame('.', $build['context'] ?? null);
        self::assertSame('Dockerfile', $build['dockerfile'] ?? null);
        self::assertSame($this->bakeTarget($service), $build['target'] ?? null);
    }

    /**
     * The Dockerfile declares its base images without defaults, so the compose
     * build needs every pin, and the pins must equal the ones bake builds with.
     */
    #[DataProvider('localImages')]
    public function testComposeBuildArgumentsMatchTheBakeDefaults(string $service): void
    {
        $build = $this->composeService($service)['build'] ?? null;
        self::assertIsArray($build);
        $args = $build['args'] ?? null;
        self::assertIsArray($args);
        ksort($args);

        $required = $this->dockerfileArgumentsWithoutDefault();
        self::assertContains('PHP_BASE_IMAGE', $required);
        $names = array_keys($args);
        sort($names);
        self::assertSame($required, $names);

        $expected = [];
        foreach ($required as $name) {
            $expected[$name] = $this->bakeVariable($name);
        }

        self::assertSame($expected, $args);
    }

    /**
     * @return array<mixed>
     */
    private function composeService(string $service): array
    {
        $compose = Yaml::parse($this->read(self::ROOT . '/compose.yml'));
        self::assertIsArray($compose);
        self::assertIsArray($compose['services'] ?? null);
        $definition = $compose['services'][$service] ?? null;
        self::assertIsArray($definition);

        return $definition;
    }

    private function bakeBlock(string $target): string
    {
        self::assertSame(1, preg_match('/^target "' . preg_quote($target, '/') . '" \{(.*?)^\}/ms', $this->read(self::ROOT . '/docker-bake.hcl'), $block), $target);

        return $block[1];
    }

    private function bakeTarget(string $target): string
    {
        self::assertSame(1, preg_match('/^\s*target\s*=\s*"([^"]+)"/m', $this->bakeBlock($target), $match), $target . ' has no Dockerfile target');

        return $match[1];
    }

    /**
     * @return list<string>
     */
    private function bakeTags(string $target): array
    {
        self::assertSame(1, preg_match('/^\s*tags\s*=\s*\[(.*?)\]/ms', $this->bakeBlock($target), $tags), $target . ' has no tags');
        preg_match_all('/"([^"]+)"/', $tags[1], $values);

        return array_map(
            fn (string $tag): string => (string) preg_replace_callback('/\$\{([A-Z_]+)\}/', fn (array $name): string => $this->bakeVariable($name[1]), $tag),
            $values[1],
        );
    }

    private function bakeVariable(string $name): string
    {
        self::assertSame(1, preg_match('/^variable "' . preg_quote($name, '/') . '" \{\s*default\s*=\s*"([^"]*)"\s*\}/m', $this->read(self::ROOT . '/docker-bake.hcl'), $match), $name);

        return $match[1];
    }

    /**
     * @return list<string>
     */
    private function dockerfileArgumentsWithoutDefault(): array
    {
        preg_match_all('/^ARG ([A-Z0-9_]+)\s*$/m', $this->read(self::ROOT . '/Dockerfile'), $matches);
        $names = $matches[1];
        sort($names);

        return $names;
    }

    private function read(string $path): string
    {
        $content = file_get_contents($path);
        self::assertIsString($content, $path);

        return $content;
    }
}
