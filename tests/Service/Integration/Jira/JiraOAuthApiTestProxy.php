<?php

/*
 * Copyright (c) 2025-2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Service\Integration\Jira;

/**
 * Test proxy exposing protected API for assertions.
 */
interface JiraOAuthApiTestProxy
{
    /**
     * @param array<string, mixed> $data
     */
    public function callGetResponse(string $method, string $url, array $data = []): object;
}
