<!-- Managed by agent: keep sections and order; edit content, not structure. -->

# AGENTS.md (root)

This file explains repo-wide conventions and where to find scoped rules.
**Precedence:** the **closest `AGENTS.md`** to the files you're changing wins. Root holds global defaults only.

## Global rules

- Keep diffs small; add tests for new code paths
- Ask first before: adding heavy deps, running full e2e suites, or repo-wide rewrites
- Never commit secrets or sensitive data to the repository
- PHP: PER-CS + Symfony style (PHP-CS-Fixer), strict types, typed parameters/returns
- Run commands via Docker Compose (`docker compose --profile dev exec app-dev ...`)
- Compose derives the project name, and with it the volume names (`timetracker_db-data`, …), from the checkout directory. In a worktree checkout named after its branch that yields fresh, empty volumes and the dev DB looks wiped; pin `name: timetracker` in the git-ignored `compose.override.yml` (or set `COMPOSE_PROJECT_NAME`). The pinned name also shares the containers: `exec app-dev` runs in whichever checkout last started it (`app-dev` bind-mounts `.`), so run `docker compose --profile dev up -d app-dev` in the worktree first
- A fresh `git worktree add` can print `post-checkout: ./bin/captainhook: not found` from hooks installed by another checkout and then exits 127, although the worktree and its files are in place. The hook is disabled in `captainhook.json` and left over from an older install: delete `post-checkout` from `git rev-parse --path-format=absolute --git-path hooks` if it contains `installed by CaptainHook`
- `git worktree remove` fails with `Permission denied` after container runs: the containers write root-owned files into the bind-mounted checkout. From the main checkout (never from inside the worktree being deleted, or `prune` finds no repository), delete the directory through a container, then prune: `docker run --rm -v <parent dir>:/w alpine rm -rf /w/<worktree dir>` and `git worktree prune`

## Minimal pre-commit checks

- Typecheck: `composer analyze` (PHPStan level 10)
- Lint/format: `composer cs-check` / `composer cs-fix`
- Tests: `composer test`

The CI "Lint & Static Analysis" gate runs FOUR static tools, not two: phpstan, phpat (`bin/phpstan analyze -c config/quality/phpat.neon`), php-cs-fixer, and rector (`bin/rector process src --config=config/quality/rector.php --dry-run`). Run all four on changed PHP before pushing — rector is the one that gets forgotten. Tools live in `bin/` (composer bin-dir), not `vendor/bin`. When a change touches a base/parent method signature, run FULL-tree phpstan (`bin/phpstan analyze --no-progress`), not file-scoped — anonymous-class overrides in `tests/` break invisibly otherwise.

The captainhook pre-commit hook runs the unit suite on the HOST php. A host without `pdo_mysql` fails with "could not find driver" — never bypass with `--no-verify`; either run the suite in the container (`docker compose --profile dev exec -T -e APP_ENV=test -e DATABASE_URL=mysql://unittest:unittest@db_unittest:3306/unittest app-dev bin/phpunit …`) or point `DATABASE_URL` at the unittest DB via a real env var. If phpat aborts with a Nette `ContainerLoader … .lock` error after a container run, it is a uid-split on `var/phpstan-phpat/` — remove that cache dir, it is not an architecture violation. Container and host runs regenerate `config/reference.php`; leave it unstaged: commit by named paths (`git add <path>`, never `git add -A`) and rebase with `--autostash`.

## Releases

A tag push releases. Two workflows run on it. `docker-publish.yml` builds and signs the images: every pushed tag carries a Cosign keyless signature, buildx SLSA provenance (`mode=max`), an in-image SBOM and a merged CycloneDX SBOM attestation. `release.yml` calls `netresearch/.github`'s `release-source-archive.yml`, which checks out the tag, refuses a lightweight tag, builds `timetracker-vX.Y.Z-source.tar.gz` with `git archive --format=tar | gzip -9 -n`, generates SPDX and CycloneDX SBOMs, attests build provenance and the SBOM, writes `checksums.txt`, signs every file with Cosign and creates the GitHub Release last, in one call, with all files attached. The build runs inside that reusable, which this repository cannot edit, so the provenance is SLSA Build Level 3 (GitHub: attestations alone give Level 2, a reusable workflow isolating the build gives Level 3). Do not create the release by hand: `release.yml` would then find a release it did not build, and an immutable release refuses the uploads. `reproducible-archive.yml` runs after each Release run and weekly, rebuilds the archive and compares it with `checksums.txt`. Verification needs `--signer-workflow lufox-digital/.github/.github/workflows/release-source-archive.yml`; SECURITY.md carries the commands and the different layout of v6.4.0. Order: on a minor release, first merge the `SECURITY.md` supported-versions table for the new line, so the tag carries it → verify main CI green → `git tag -s vX.Y.Z -m "vX.Y.Z"` → `git push origin vX.Y.Z` → the release appears with auto-generated notes → rewrite the notes with `gh release edit vX.Y.Z --notes-file <notes>` (only the notes; files and tag are fixed). The metadata-action strips the leading `v`: images are `:6.0.0`/`:6.0`/`:6`. Credit contributors inline per change with `@mentions` (GitHub builds the Contributors row from body mentions); auto-generated notes miss direct pushes — cross-check via the compare API.

## Index of scoped AGENTS.md

| Path | Purpose |
|------|---------|
| [`src/AGENTS.md`](src/AGENTS.md) | PHP backend code patterns, Symfony conventions |
| [`tests/AGENTS.md`](tests/AGENTS.md) | Testing patterns, PHPUnit, test database setup |
| [`frontend/AGENTS.md`](frontend/AGENTS.md) | SolidJS SPA: bun commands, Solid 1.9 conventions, i18n, a11y |
| [`e2e/AGENTS.md`](e2e/AGENTS.md) | Playwright e2e suite: stack, test users, frozen clock |

## When instructions conflict

- The nearest `AGENTS.md` wins. Explicit user prompts override files.
- For Symfony-specific patterns, defer to `src/AGENTS.md`.
