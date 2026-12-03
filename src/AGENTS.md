<!-- Managed by agent: keep sections and order; edit content, not structure. -->

# AGENTS.md — src/

## Overview

Symfony 8 application code: controllers, services, entities, repositories, security, and commands.
Uses Doctrine ORM 3, Twig templating, and PER-CS + Symfony coding style.

## Setup & environment

- Install: `composer install --ignore-platform-req=php` (needed until `laminas/laminas-ldap` declares PHP 8.6 support)
- PHP version: 8.6
- Framework: Symfony 8
- Required extensions: `ldap`, `pdo_mysql`, `mbstring`, `json`, `intl`
- Environment: Copy `.env` to `.env.local` and configure `DATABASE_URL`, `LDAP_*`

## Build & tests (prefer file-scoped)

- Typecheck a file: `bin/phpstan analyze src/Path/To/File.php` (level 10 via phpstan.neon)
- Format a file: `bin/php-cs-fixer fix src/Path/To/File.php`
- Lint a file: `php -l src/Path/To/File.php`
- Test a file: `bin/phpunit tests/Path/To/FileTest.php`
- Full build: `composer analyze && composer cs-check && composer test`

## Code style & conventions

- Follow PER-CS + Symfony coding style (enforced by PHP-CS-Fixer, see `.php-cs-fixer.dist.php`)
- Use strict types: `declare(strict_types=1);`
- Type hints: always use for parameters and return types
- Naming: `camelCase` for methods, `PascalCase` for classes
- Abbreviations are spelled like words in directories and namespaces: `App\Dto`, never `App\DTO` (ADR-029, #1019: both existed side by side and collided on case-insensitive filesystems). `python3 scripts/path-case-check.py` enforces it below `src/` and `tests/` and fails on any two tracked paths that differ only in letter case
- Visibility: always declare (public, protected, private)
- PHPDoc: required for public APIs, include `@param` and `@return`

### Symfony-specific

- Controllers: thin, delegate to services under `App\Service`
- Routing: use PHP 8 attributes (`#[Route(...)]`)
- DI: prefer constructor injection with autowiring
- Entities: use typed properties, no setters where possible
- Repositories: extend `ServiceEntityRepository`, use query builders

## Security & safety

- Validate and sanitize all user inputs via Symfony Validator
- Use Doctrine prepared statements (never concatenate SQL)
- Escape output in Twig templates (`{{ var|e }}` is default)
- Never execute dynamic code or use unsafe functions
- Sensitive data: never log or expose in errors
- CSRF protection: enable for all forms
- XSS protection: escape all user-generated content

## PR/commit checklist

- [ ] Tests pass: `composer test`
- [ ] PHPStan level 10 clean: `composer analyze`
- [ ] Code style clean (PER-CS + Symfony): `composer cs-check`
- [ ] No deprecated functions used
- [ ] Public methods have PHPDoc
- [ ] Security: inputs validated, outputs escaped
- [ ] Migrations: included if schema changed

## Good vs. bad examples

**Good**: Proper type hints and strict types
```php
declare(strict_types=1);

final class TimeCalculationService
{
    public function calculateDuration(int $startMinutes, int $endMinutes): int
    {
        return $endMinutes - $startMinutes;
    }
}
```

**Bad**: Missing type hints
```php
class TimeCalculationService
{
    public function calculateDuration($start, $end)
    {
        return $end - $start;
    }
}
```

**Good**: Thin controller with service
```php
#[Route('/api/entries', methods: ['GET'])]
public function list(EntryService $entryService): JsonResponse
{
    return new JsonResponse($entryService->getEntries());
}
```

**Bad**: Fat controller with business logic
```php
#[Route('/api/entries', methods: ['GET'])]
public function list(EntityManagerInterface $em): JsonResponse
{
    $entries = $em->getRepository(Entry::class)->findAll();
    $result = [];
    foreach ($entries as $entry) {
        // ... lots of transformation logic
    }
    return new JsonResponse($result);
}
```

## When stuck

- Symfony docs: https://symfony.com/doc/current/
- Doctrine ORM: https://www.doctrine-project.org/projects/orm.html
- Review existing patterns in this codebase
- Check root AGENTS.md for project-wide conventions

## House Rules

- Keep controllers in `Controller/` organized by feature (e.g., `Interpretation/`, `Status/`)
- Services go in `Service/` with clear single responsibilities
- Entities are read-only where possible; mutations via services
- Use `final` classes unless inheritance is explicitly needed
- On any "validation blocks deactivate/re-save" report, grandfather the ENTIRE
  `*SaveDto` constraint family in one pass (uniqueness + length + format), not
  just the constraint that was hit: when editing an existing entity (`id > 0`)
  whose persisted value is unchanged, skip the check (fetch current by id,
  compare `(string) $current->getX() === $value` so a NULL persisted value
  equals `''`). Declarative `#[Assert\NotBlank/Length]` can't see the DB —
  convert to a custom validator (e.g. `ValidUserAbbr`) to grandfather. Narrow
  nullable DTO ids before `> 0`
- `App\Entity\Holiday` has a `DateTime` primary key the ORM can't manage
  (persist/hydrate blow up stringifying the identifier) — do ALL holiday read
  AND write via DBAL (`$connection->fetchAllAssociative`/`insert`/`delete`),
  never the ORM; reference `GetHolidaysAction`. Holidays are create+delete only
  (immutable). Validate dates with `#[Assert\Date]`, never `new DateTime()`
  (it rolls impossible dates over instead of throwing). The list exposes a
  synthetic `Ymd` int `id` for the grid; delete keys on `{ day }`
- The production image self-migrates on container start
  (`docker/php/docker-entrypoint.sh`, opt out `AUTO_MIGRATE=0`): waits for the
  DB, runs pending Doctrine migrations, then execs php-fpm. `sql/full.sql`
  seeds `doctrine_migration_versions` so a fresh install reads as
  up-to-date; an un-versioned legacy DB (schema present, 0 version rows) is
  baselined from live schema — but a PARTIALLY-versioned DB is NOT
  auto-baselined, so pre-flight `doctrine:migrations:version '<FQCN>' --add`
  any present-but-unrecorded migration before deploying. Use `dbal:run-sql`
  (DoctrineBundle 3.2.4 dropped `doctrine:query:sql`)

## Deployment, CI & merge (operational)

- Merge gate for `netresearch/timetracker` (PRs to `main`) blocks on two things:
  the required status check `CI Success` and the branch's
  `required_conversation_resolution`. A **Copilot review is NOT part of the
  gate**: the `Copilot review for default branch` ruleset carries a
  `copilot_code_review` rule, which only auto-REQUESTS a review once the PR
  leaves draft (`review_draft_pull_requests: false`), and no
  `required_approving_review_count` rule exists at all. The account's Copilot
  review quota runs out regularly, so treat a delivered Copilot review as a
  bonus: wait for it when it comes, never block on it. What the machine
  enforces is narrower than the team rule: `required_conversation_resolution`
  only closes open threads, it cannot tell whether anybody reviewed. The team
  rule is that a PR gets reviewed until a round turns up no findings — an agent
  review counts. `strict_required_status_checks_policy: true` also means the
  branch must be up to date with `main` before `CI Success` counts, so a moved
  base needs a rebase and a re-run. `CI Success` is the
  `.github/workflows/ci.yml` `ci-success` job — a single aggregate over
  `[setup, frontend, lint, test-unit, test-integration, e2e]`, added so branch
  protection needs one check instead of enumerating all jobs + the e2e
  shards. Codecov/SonarCloud are NOT part of that aggregate — they stay
  reporting-only and a red result there does not block merge. Rector is a
  CI-only lint gate, NOT in CaptainHook — run `composer rector`/`--dry-run` on
  changed PHP before pushing. Local PHPStan gives false negatives from a stale
  shared `var/cache` container XML — warm the cache before trusting it (never
  `cache:clear --no-warmup`). codecov's e2e coverage upload is flaky —
  `gh run rerun` heals it, keeping the head SHA
- Prod = `tt.netresearch.de`, container `timetracker` (php-fpm) fronted by
  `timetracker_httpd` (nginx) on `utility3.nr` (SSH `root@utility3.nr`, default
  ssh-agent) — `tt.netresearch.de` IS PRODUCTION, there is NO separate "review
  environment" despite the domain name; never offer a "review deploy" there.
  "Hot-deploy the last main merge" = pull the floating
  `ghcr.io/lufox-digital/timetracker:production` tag (verify
  `org.opencontainers.image.revision` == the merge commit and its
  `docker-publish.yml` run is success). `:production` floats: the scheduled
  `docker-publish.yml` run retags it to `main` HEAD every day, so to deploy a
  known release pull the semver tag (`:6.4.0`) instead. Measured 2026-11-25,
  production runs the major release tag `ghcr.io/lufox-digital/timetracker:6`
  (version 6.5.0), not `:production`, so a fix merged to
  `main` is live only after a release and a deploy. Before reasoning from
  production behaviour, read the running revision
  (`docker inspect timetracker --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'`)
  and check a fix against it with `git merge-base --is-ancestor <fix> <revision>`.
  The image ships an empty `.env`, so a "diff the image `.env` against the mounted env file" check
  returns nothing; find newly required variables by diffing the `%env(...)%`
  references under `config/` between the running and the new revision, and add
  them to the managed env file source too, since a hand edit on the host is
  overwritten by the next configuration-management run. Frontend assets live
  in the persisted volume `timetracker_pub_v5`, so `docker cp build-ui` out of the new image
  into the volume AFTER the container is healthy (rollback-safe). Attach BOTH
  `timetracker` + `mariadb` nets before start (`docker create → network
  connect → start`). Park the old container as `timetracker-pre-<new sha>`.
  Migrating deploys: back up first (`mariadb-dump` via the URL user — root has
  no pw) and pre-flight each pending migration's columns. For local testing use
  the dev compose stack (`COMPOSE_PROFILES=dev`, port 8765, `APP_ENV=dev`)

## Index direction vs. MIN/MAX loose scan

MariaDB 10.11 cannot use a loose scan (`Using index for group-by`) for `MIN()`/`MAX()` over a `DESC` key part — a `(col, day DESC)` index turns `SELECT col, MAX(day) … GROUP BY col` into a full index scan (~240k rows, ~150 ms), while plain ASC `(col, day)` loose-scans in ~1 ms AND still serves `WHERE col=X ORDER BY day DESC` without filesort (backward scan). That is why `Version20260704_LastActivityIndexesAscLooseScan` recreated the three `idx_entries_*_day` indexes ASC. Before adding a `DESC` key part, check whether an aggregate reads the index; verify with a real `EXPLAIN`, not from docs or tickets.

## Settings/2FA endpoint conventions

- Write actions (SaveSettings, ChangePassword): `{"success": true}` / `{"success": false, "message": <translated>}`; HTTP 422 on validation failure, 403 on auth-source refusal.
- 2FA state-changing actions (ConfirmTotpEnrollment, DisableTwoFactor): `{"enabled": true|false, …}` — the toggle state, not generic success. StartTotpEnrollment is the exception: it returns the enrollment material (`provisioningUri`, `secret`), no `enabled` field.
- Errors translate via `$this->translate()` (`messages` domain); DTO violations via the `validators` domain. Both need de/es/fr/ru entries — `debug:translation` does NOT detect `translate()`-wrapped strings.
- Admin `/user/save` `authSource` is TRI-STATE (`?string`, ADR-018 D1): `null` (legacy client) = no source change and never clears an existing local hash; `'ldap'` clears the hash; `'local'` sets/keeps a password (new local account without password → 422). Probe "has a local password" with `User::isLocalAccount()`, never `getPassword() === null` — `getPassword()` synthesises an LDAP signature and never returns null.
