# Copyright (c) 2026 Netresearch DTT GmbH
# SPDX-License-Identifier: AGPL-3.0-only
"""Tests for scripts/path-case-check.py (#1019).

Run from the repository root: python3 -m unittest discover -s scripts/tests
"""

from __future__ import annotations

import importlib.util
import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "path-case-check.py"
_spec = importlib.util.spec_from_file_location("path_case_check", SCRIPT)
assert _spec is not None
assert _spec.loader is not None
checker = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(checker)


class CaseCollisionsTest(unittest.TestCase):
    def test_directories_that_differ_only_in_case_collide(self) -> None:
        self.assertEqual(
            [["src/DTO", "src/Dto"]],
            checker.case_collisions(["src/DTO/A.php", "src/Dto/B.php"]),
        )

    def test_files_that_differ_only_in_case_collide(self) -> None:
        self.assertEqual(
            [["README.md", "readme.md"]],
            checker.case_collisions(["README.md", "readme.md"]),
        )

    def test_distinct_paths_do_not_collide(self) -> None:
        self.assertEqual([], checker.case_collisions(["src/Dto/A.php", "src/Dto/B.php"]))


class UppercaseNamespaceDirsTest(unittest.TestCase):
    def test_capitalised_abbreviation_below_src_is_reported(self) -> None:
        self.assertEqual(["src/HTTP"], checker.uppercase_namespace_dirs(["src/HTTP/Client.php"]))

    def test_capitalised_abbreviation_below_tests_is_reported(self) -> None:
        self.assertEqual(["tests/DTO"], checker.uppercase_namespace_dirs(["tests/DTO/ATest.php"]))

    def test_abbreviation_spelled_like_a_word_passes(self) -> None:
        self.assertEqual([], checker.uppercase_namespace_dirs(["src/Dto/Jira/JiraIssue.php", "src/Api2/X.php"]))

    def test_class_file_names_are_not_checked(self) -> None:
        self.assertEqual([], checker.uppercase_namespace_dirs(["src/Util/LOReadFilter.php"]))

    def test_directories_outside_the_psr4_roots_are_not_checked(self) -> None:
        self.assertEqual([], checker.uppercase_namespace_dirs(["docs/ADR/x.md", "frontend/src/API/x.ts"]))


class ExitStatusTest(unittest.TestCase):
    """Runs the script as CI does, inside a throwaway repository."""

    def run_in_repo(self, files: list[str]) -> subprocess.CompletedProcess[str]:
        with tempfile.TemporaryDirectory() as repo:
            # Drop every inherited GIT_* variable: run from a hook or `git rebase
            # --exec`, GIT_DIR or GIT_INDEX_FILE would point the fixture's
            # update-index calls at the caller's repository instead of this one.
            env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
            env.update({"GIT_CONFIG_GLOBAL": os.devnull, "GIT_CONFIG_NOSYSTEM": "1"})
            subprocess.run(["git", "init", "-q", repo], check=True, env=env)
            for name in files:
                path = Path(repo, name)
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("x\n")
            if files:
                # update-index records both spellings even where the
                # filesystem would fold them into one directory.
                for name in files:
                    blob = subprocess.run(
                        ["git", "-C", repo, "hash-object", "-w", name],
                        check=True, capture_output=True, text=True, env=env,
                    ).stdout.strip()
                    subprocess.run(
                        ["git", "-C", repo, "update-index", "--add", "--cacheinfo", f"100644,{blob},{name}"],
                        check=True, env=env,
                    )
            return subprocess.run(
                [sys.executable, str(SCRIPT)], cwd=repo, capture_output=True, text=True, env=env,
            )

    def test_clean_tree_exits_0(self) -> None:
        result = self.run_in_repo(["src/Dto/A.php"])
        self.assertEqual(0, result.returncode, result.stdout + result.stderr)

    def test_collision_exits_1_and_names_both_paths(self) -> None:
        result = self.run_in_repo(["src/DTO/A.php", "src/Dto/B.php"])
        self.assertEqual(1, result.returncode)
        self.assertIn("::error::Paths differ only in letter case: src/DTO, src/Dto", result.stdout)

    def test_capitalised_directory_exits_1(self) -> None:
        result = self.run_in_repo(["src/HTTP/Client.php"])
        self.assertEqual(1, result.returncode)
        self.assertIn("::error::Directory src/HTTP", result.stdout)

    def test_inherited_git_index_file_is_not_written(self) -> None:
        with tempfile.TemporaryDirectory() as outside:
            foreign_index = Path(outside, "index")
            with mock.patch.dict(os.environ, {"GIT_INDEX_FILE": str(foreign_index)}):
                result = self.run_in_repo(["src/Dto/A.php"])
            self.assertEqual(0, result.returncode, result.stdout + result.stderr)
            self.assertFalse(foreign_index.exists())

    def test_empty_repository_exits_2(self) -> None:
        result = self.run_in_repo([])
        self.assertEqual(2, result.returncode)
        self.assertIn("returned no paths", result.stderr)


if __name__ == "__main__":
    unittest.main()
