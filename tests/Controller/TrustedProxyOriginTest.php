<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Controller;

use PHPUnit\Framework\Attributes\CoversNothing;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunInSeparateProcess;
use PHPUnit\Framework\TestCase;

/** @internal */
#[CoversNothing]
final class TrustedProxyOriginTest extends TestCase
{
    /** @return iterable<string, array{string, string, string}> */
    public static function proxySettings(): iterable
    {
        yield 'listed peer' => ['["192.0.2.1"]', '', 'https://tracker.example'];
        yield 'unlisted peer' => ['["192.0.2.2"]', '', 'http://tt.test:6300'];
        yield 'trust direct peer explicitly disabled' => ['["192.0.2.2"]', 'false', 'http://tt.test:6300'];
        yield 'unrecognized flag' => ['', 'typo', 'http://tt.test:6300'];
        yield 'trust direct peer' => ['', '1', 'https://tracker.example'];
    }

    #[DataProvider('proxySettings')]
    #[RunInSeparateProcess]
    #[PreserveGlobalState(false)]
    public function testFrontControllerUsesConfiguredProxy(string $list, string $all, string $origin): void
    {
        // HTTP SAPIs can expose process environment variables only in $_ENV.
        unset($_SERVER['TRUSTED_PROXY_LIST'], $_SERVER['TRUSTED_PROXY_ALL']);
        $_ENV['TRUSTED_PROXY_LIST'] = $list;
        $_ENV['TRUSTED_PROXY_ALL'] = $all;
        $_SERVER['APP_DEBUG'] = '0';
        $_SERVER['REMOTE_ADDR'] = '192.0.2.1';
        $_SERVER['REQUEST_METHOD'] = 'GET';
        $_SERVER['REQUEST_URI'] = '/.well-known/security.txt';
        $_SERVER['HTTP_HOST'] = 'tt.test:6300';
        $_SERVER['HTTP_X_FORWARDED_HOST'] = 'tracker.example';
        $_SERVER['HTTP_X_FORWARDED_PROTO'] = 'https';
        $_SERVER['HTTP_X_FORWARDED_PORT'] = '443';

        $this->expectOutputRegex('~^Canonical: ' . preg_quote($origin, '~') . '/\.well-known/security\.txt$~m');
        require_once __DIR__ . '/../../public/index.php';
    }
}
