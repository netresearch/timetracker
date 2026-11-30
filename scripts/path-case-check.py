#!/usr/bin/env python3
# Copyright (c) 2026 Netresearch DTT GmbH
# SPDX-License-Identifier: AGPL-3.0-only
"""Fail when tracked paths would collide or drift on a case-insensitive filesystem.

Issue #1019: `src/DTO` (namespace `App\\DTO`) and `src/Dto` (`App\\Dto`)
lived side by side for ten months, and so did `tests/DTO` and `tests/Dto`.
Nothing noticed, because every place that checks the code is case-sensitive:
Linux CI runners and containers keep the two directories apart, PHP resolves
namespaces case-insensitively, and Composer's PSR-4 lookup found each file
under its own spelling. On macOS and Windows, whose default filesystems ignore
case, a checkout folds both directories into one.

Two checks, both over `git ls-files`, so they see exactly what a clone gets:

1. No two tracked paths (files or the directories leading to them) may differ
   only in letter case, anywhere in the repository.
2. Directory names below the PSR-4 roots `src/` and `tests/` spell an
   abbreviation like a word (`Dto`, `Api`, `Http`), never as a run of two or
   more capitals (`DTO`, `API`). Such a directory is a namespace segment; one
   rule that needs no per-word decision is what keeps a second spelling of the
   same namespace from appearing. Symfony's documentation spells its DTO
   examples the same way (`UserDto`).

Exits 1 and lists every finding when either check fails.
"""

from __future__ import annotations

import re
import subprocess
import sys
from collections import defaultdict

PSR4_ROOTS = ("src/", "tests/")
UPPERCASE_RUN = re.compile(r"[A-Z]{2,}")


def tracked_paths() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", "-z"], capture_output=True, check=True
    ).stdout.decode("utf-8")
    return [p for p in out.split("\0") if p]


def all_prefixes(paths: list[str]) -> set[str]:
    """Every file path plus every directory that leads to one."""
    result: set[str] = set()
    for path in paths:
        parts = path.split("/")
        for i in range(1, len(parts) + 1):
            result.add("/".join(parts[:i]))
    return result


def case_collisions(paths: list[str]) -> list[list[str]]:
    groups: dict[str, set[str]] = defaultdict(set)
    for entry in all_prefixes(paths):
        groups[entry.casefold()].add(entry)
    return sorted(sorted(g) for g in groups.values() if len(g) > 1)


def uppercase_namespace_dirs(paths: list[str]) -> list[str]:
    found: set[str] = set()
    for path in paths:
        if not path.startswith(PSR4_ROOTS):
            continue
        parts = path.split("/")[:-1]  # directories only; file names are classes
        for i in range(1, len(parts)):
            if UPPERCASE_RUN.search(parts[i]):
                found.add("/".join(parts[: i + 1]))
    return sorted(found)


def main() -> int:
    paths = tracked_paths()
    if not paths:
        print("path-case-check: git ls-files returned no paths", file=sys.stderr)
        return 2

    collisions = case_collisions(paths)
    uppercase = uppercase_namespace_dirs(paths)

    for group in collisions:
        print("::error::Paths differ only in letter case: " + ", ".join(group))
    for directory in uppercase:
        print(
            f"::error::Directory {directory} spells an abbreviation in capitals;"
            " name it like a word (DTO -> Dto, API -> Api)"
        )

    if collisions or uppercase:
        return 1
    print(f"path-case-check: {len(paths)} tracked paths, no case problems")
    return 0


if __name__ == "__main__":
    sys.exit(main())
