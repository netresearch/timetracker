# ADR-029: Abbreviations Spelled Like Words in Paths and Namespaces

**Status:** Accepted — 2026-11-30
**Relates to:** [ADR-022](ADR-022-v2-api-layer-and-response-dtos.md) (put the response DTOs into `src/Dto/Response/`)

## Context

[Issue #1019](https://github.com/netresearch/timetracker/issues/1019) reported that `src/` contains both `DTO/` and `Dto/`. `tests/` had the same pair. The two spellings were two namespaces:

- `App\Dto` (`src/Dto`, 44 files): request DTOs since 2025-08-26 (`c4e50487`), response DTOs per ADR-022 since 2026-07.
- `App\DTO` (`src/DTO`, 22 files): Jira DTOs added 2026-01-09 (`36bcd053`), later Personio, Tempo and sync DTOs.

On macOS and Windows, whose default filesystems ignore letter case, a checkout folds both directories into one. Nothing in the project could notice that:

- CI runners and the containers run Linux, whose filesystems keep `DTO` and `Dto` apart.
- PHP resolves namespaces without regard to case, and Composer's PSR-4 autoloader found each file under the spelling it was written with.
- When the PHPat architecture gate was made to enforce its rules (`9208b96a`, 2026-07-02), `App\DTO` was added as a second allowed namespace next to `App\Dto`. The drift was visible at that point and was accommodated instead of resolved.
- No document named a spelling, so every author decided again for each abbreviation.

No external standard settles the question. PSR-1 asks for StudlyCaps class names and PER-CS says nothing about abbreviations. The PHP ecosystem is mixed: PHP itself (`PDO`, `DOMDocument`) and Doctrine (`Doctrine\DBAL`, `Doctrine\ORM`) write them in capitals, Symfony mostly as words (`HttpKernel`, `Uuid`, `Dsn`), and Symfony's documentation names its DTO examples `UserDto` and `SearchDto` (`controller.rst`, branch 7.4).

## Decision

**Abbreviations in directory and namespace names are spelled like words: `Dto`, `Api`, `Http` — never `DTO`, `API`, `HTTP`.** `App\DTO` and `Tests\DTO` are merged into `App\Dto` and `Tests\Dto`; the second PHPat selector for `App\DTO` is removed.

The main reason is that the project follows Symfony's coding style (`AGENTS.md`: PER-CS + Symfony style), and Symfony spells abbreviations like words: `HttpKernel`, `HttpFoundation`, `Uuid`, `Dsn` — and `UserDto` / `SearchDto` in its own documentation of request DTOs (`#[MapQueryString]`, `#[MapRequestPayload]`). Symfony is not entirely consistent (`IOException`, `DOMCaster` exist), but its prevailing spelling and every DTO example point the same way.

A second reason is that this rule needs no decision per word and can therefore be checked by a machine. "Capitals for abbreviations" needs somebody to decide whether `ID`, `URL`, `OAuth` or `Jira` count, and that decision is exactly what came out differently for `DTO` and `Dto`. "Spell it like a word" reduces to: no directory name contains two capitals in a row.

**`scripts/path-case-check.py` enforces it**, in the `Lint & Static Analysis` CI job and as the first CaptainHook pre-commit action. It reads `git ls-files` and fails when

1. two tracked paths, files or directories anywhere in the repository, differ only in letter case, or
2. a directory below the PSR-4 roots `src/` and `tests/` contains two or more consecutive capitals.

Class names are not checked. Five existing classes carry `OAuth` or `LO` (`JiraOAuthApiService`, `LOReadFilter`, …), where the capitals are a product's own spelling; a case-only clash between two class files is still caught by the first check.

## Consequences

- A checkout on a case-insensitive filesystem gets one `Dto` directory and one namespace.
- Code that imported `App\DTO\…` must import `App\Dto\…`. Branches created before this change fail to autoload those classes on Linux until they are rebased and their imports are updated.
- A new directory such as `src/API` fails CI and the pre-commit hook with a message that names the directory and the expected spelling.
- The check runs on the runner's own `python3` before any container work, so it costs seconds.
- Considered and rejected: `DTO` for both. It matches PHP core and Doctrine but not Symfony's style, and would have meant moving 44 files instead of 22, renaming every `*Dto` class to keep the class names consistent with the directory, and changing ADR-022, the Rector and Sonar configuration and the architecture test — and it leaves the per-word decision in place, so it could not be enforced.
