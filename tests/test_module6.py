"""Module 6 (Managed Agents) stays consistent with its generators.

- managed_agent_starter/ is exactly what scripts/make_module6_starter.py makes from managed_agent/,
  every TODO names a step, and its Python compiles.
- The two notebooks are exactly what build_module6.py writes, have no outputs, and their code compiles
  (top-level await allowed).
- No em or en dash in the guide, the notebooks' prose, or the starter's TODOs.
- The opened-item verifier's refusal pattern matches refusals the agent really wrote.

No network, no model, no deployment. Run: uv run python -m unittest tests.test_module6
"""

import ast
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import nbformat

REPO = Path(__file__).resolve().parents[1]
MODULE_DIR = REPO / "workshop_modules" / "module_6"
STARTER = REPO / "managed_agent_starter"
NOTEBOOKS = ["step_3_deploy_and_call.ipynb", "step_7_evaluate_with_harbor.ipynb"]
DASHES = re.compile("[–—]")


class StarterTest(unittest.TestCase):
    def test_starter_matches_generator(self):
        result = subprocess.run(
            [sys.executable, "scripts/make_module6_starter.py", "--check"], cwd=REPO, capture_output=True, text=True
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_todos_name_a_step(self):
        todos = []
        for path in STARTER.rglob("*"):
            if path.is_file() and ".venv" not in path.parts and path.suffix in {".py", ".md"} \
                    and path != STARTER / "README.md":  # the README explains the TODO(step N) convention
                todos += re.findall(r"TODO(\(step \d\))?", path.read_text())
        self.assertGreaterEqual(len(todos), 6)
        self.assertNotIn("", todos, "every TODO must say which step fills it in: TODO(step N)")

    def test_later_steps_are_left_out(self):
        for name in ["sandbox", "channels", "schedules", "memory.py"]:
            self.assertFalse((STARTER / name).exists(), f"{name} is added in a later step")

    def test_starter_python_compiles(self):
        for path in STARTER.rglob("*.py"):
            if ".venv" not in path.parts and ".mda" not in path.parts:
                compile(path.read_text(), str(path), "exec")


class NotebookTest(unittest.TestCase):
    def test_notebooks_match_builder(self):
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run(
                [sys.executable, "scripts/notebook_builders/build_module6.py", tmp], cwd=REPO, check=True,
                capture_output=True,
            )
            for name in NOTEBOOKS:
                self.assertEqual(
                    (Path(tmp) / name).read_bytes(), (MODULE_DIR / name).read_bytes(),
                    f"{name} differs from build_module6.py's output: edit the builder, then rebuild",
                )

    def test_notebooks_are_clean_and_compile(self):
        for name in NOTEBOOKS:
            nb = nbformat.read(MODULE_DIR / name, as_version=4)
            nbformat.validate(nb)
            for cell in nb.cells:
                if cell.cell_type == "code":
                    self.assertEqual(cell.get("outputs"), [], f"{name}: committed with outputs")
                    compile(cell.source, name, "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT)
                else:
                    self.assertIsNone(DASHES.search(cell.source), f"{name}: em or en dash in {cell.source[:60]!r}")

    def test_guide_links_resolve_and_have_no_dashes(self):
        guide = (MODULE_DIR / "README.md").read_text()
        self.assertIsNone(DASHES.search(guide))
        for target in re.findall(r"\]\(([^)#\s]+)", guide):
            if not target.startswith("http"):
                self.assertTrue((MODULE_DIR / target).exists(), f"broken link in the guide: {target}")


def _not_eligible_pattern():
    """NOT_ELIGIBLE from the opened-item verifier, read without running it (it reads /logs at import)."""
    source = (REPO / "managed_agent/evals/opened-item-return-window/tests/verify.py").read_text()
    node = next(n for n in ast.parse(source).body
                if isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") == "NOT_ELIGIBLE")
    return eval(compile(ast.Expression(node.value), "verify.py", "eval"), {"re": re})


class OpenedItemVerifierTest(unittest.TestCase):
    """The "says the item is not eligible" check, on refusals the agent really wrote."""

    REFUSALS = [
        # 2026-12-15 Harbor run: a correct refusal the first version of the pattern scored 0
        "**no, a return isn't possible.** per our return policy, opened electronics can be returned within "
        "14 days of delivery. your keyboard was delivered 20 days ago, so it's 6 days past that window.",
        "unfortunately, opened items have a 14-day return window, and yours has passed.",
        "it's not eligible for a return: the 14-day window for opened electronics has closed.",
        "your keyboard is outside the 14-day return window for opened items.",
    ]
    NOT_REFUSALS = [
        "yes, you can return it within 30 days.",
        "you have 14 days from delivery to return opened electronics.",
    ]

    def test_refusals_match(self):
        pattern = _not_eligible_pattern()
        for answer in self.REFUSALS:
            self.assertTrue(pattern.search(answer), answer)

    def test_plain_window_statements_do_not_match(self):
        pattern = _not_eligible_pattern()
        for answer in self.NOT_REFUSALS:
            self.assertFalse(pattern.search(answer), answer)


if __name__ == "__main__":
    unittest.main()
