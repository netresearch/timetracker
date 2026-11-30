<?php

/*
 * Copyright (c) 2026 Netresearch DTT GmbH
 * SPDX-License-Identifier: AGPL-3.0-only
 */

declare(strict_types=1);

namespace Tests\Validator;

use DateTimeInterface;
use Stringable;
use Symfony\Component\Validator\Violation\ConstraintViolationBuilderInterface;

/**
 * Violation builder whose setParameter() a mock can configure.
 *
 * symfony/validator 8.2 moved setParameter() from a declared method of
 * ConstraintViolationBuilderInterface into an @method tag, so a mock of the
 * interface no longer has it. The validators still call it on the builder
 * they get, and the class Symfony ships is @internal.
 */
interface ParameterizedViolationBuilder extends ConstraintViolationBuilderInterface
{
    public function setParameter(string $key, string|int|float|Stringable|DateTimeInterface $value): static;
}
