#!/usr/bin/env python3
"""Index overrides in v42_alignment_adapter, on the real V4.2 aligner and ph_index.

Needs SIRAJ_REPRO_ROOT. A missing aligner, index or overrides file fails, it does not skip.
Named to sort after test_v42_madd_aarid_filter.py, which must import the adapter first with its stub.
The real aligner is loaded under its own name and patched into the adapter only while each test runs.
Student input is built from the reference groups; no text or phonemes are written here, only code points.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

SERVER_DIR = Path(__file__).resolve().parent
OVERRIDES = SERVER_DIR.parent / "shared" / "indexOverrides.json"
BUILDER = SERVER_DIR.parent / "scripts" / "build_index_overrides.py"
sys.path.insert(0, str(SERVER_DIR))

import v42_alignment_adapter as adapter  # noqa: E402
from quran_transcript import Aya  # noqa: E402
from test_v42_reference_index_real import EXPECTED_MISMATCHES  # noqa: E402

TAA_MARBUTA_KIND = "TAA_MARBUTA_TANWEEN_FATH_WAQF"
# the ayahs whose last word ends in taa marbuta with tanween fath, found by the builder's rule
TAA_MARBUTA = {(79, 11), (88, 4), (88, 11), (89, 28), (98, 2)}
EXPLICIT_KINDS = {
    (82, 19): "MADD_BEFORE_FINAL_WAQF_DROPPED",
    (83, 3): "HAMZA_VOWEL_DROPPED",
    (83, 31): "EXTRA_MADD_GROUP",
}
# reference groups replaced, and what the model wrote there in the clean recordings of 2026-10-29
EXPECTED_CODE_POINTS = {
    TAA_MARBUTA_KIND: (["0647"], ["062A+064E", "0627+0627"]),
    "MADD_BEFORE_FINAL_WAQF_DROPPED": (["0627+0627+0627+0627"], []),
    "HAMZA_VOWEL_DROPPED": (["0621+064E"], ["0621"]),
    "EXTRA_MADD_GROUP": ([], ["0627+0627"]),
}


def _load(path: Path, name: str):
    if not path.is_file():
        raise FileNotFoundError(f"missing: {path}")
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _real_v42():
    source = Path(os.environ["SIRAJ_REPRO_ROOT"]) / "source" / "siraj_alignment_baseline_v4_2.py"
    return _load(source, "_real_v42_for_override_tests")


def _reference(surah: int, ayah: int) -> list:
    return adapter._phoneme_groups(Aya(surah, ayah).get().uthmani)


class _RealAligner(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.v42 = _real_v42()
        cls.bridge = cls.v42.VerifiedQuranBridge(ph_index_path=str(adapter.PH_INDEX_PATH))
        cls.doc = json.loads(OVERRIDES.read_text(encoding="utf-8"))
        cls.by_ayah = {(o["surah"], o["ayah"]): o for o in cls.doc["overrides"]}

    def setUp(self):
        for name in ("VerifiedQuranBridge", "SirajAlignmentBaselineV4"):
            patcher = mock.patch.object(adapter, name, getattr(self.v42, name))
            patcher.start()
            self.addCleanup(patcher.stop)

    def _align(self, surah: int, ayah: int, groups: list) -> dict:
        return adapter.align_muaalem_to_v42(surah, ayah, "".join(groups))

    def _index_form(self, surah: int, ayah: int) -> list:
        return adapter._overridden_chunks(_reference(surah, ayah), self.by_ayah[(surah, ayah)])


class TestOverridesFile(_RealAligner):
    def test_file_matches_a_fresh_build_on_the_real_index(self):
        builder = _load(BUILDER, "_build_index_overrides_for_tests")
        fresh = builder.build(self.bridge)
        self.assertEqual(builder.without_timestamp(self.doc), builder.without_timestamp(fresh))

    def test_the_file_records_the_index_it_was_built_against(self):
        self.assertEqual(self.doc["index"]["sha256"], adapter._ph_index_sha256())

    def test_every_known_mismatch_has_one_override_and_none_is_left(self):
        self.assertEqual(len(self.by_ayah), len(self.doc["overrides"]))
        self.assertEqual(set(self.by_ayah), EXPECTED_MISMATCHES)
        self.assertEqual(self.doc["unresolved"], [])

    def test_the_rule_finds_the_five_and_the_other_three_are_explicit(self):
        by_rule = {k for k, o in self.by_ayah.items() if o["source"]["type"] == "RULE"}
        self.assertEqual(by_rule, TAA_MARBUTA)
        self.assertEqual({k for k, o in self.by_ayah.items() if o["kind"] == TAA_MARBUTA_KIND}, TAA_MARBUTA)
        explicit = {k: o for k, o in self.by_ayah.items() if o["source"]["type"] == "EXPLICIT"}
        self.assertEqual({k: o["kind"] for k, o in explicit.items()}, EXPLICIT_KINDS)
        for key, o in explicit.items():
            with self.subTest(ayah=key):
                self.assertTrue(o["source"]["result_file"].endswith("_ai.json"))
                self.assertTrue(o["source"]["execution_timestamp"].startswith("2026-10-29T"))

    def test_code_points_are_what_the_model_wrote(self):
        for key, o in self.by_ayah.items():
            with self.subTest(ayah=key):
                self.assertEqual((o["ref_groups_cps"], o["replacement_cps"]), EXPECTED_CODE_POINTS[o["kind"]])

    def test_overridden_reference_matches_the_index_rows(self):
        for (surah, ayah), o in self.by_ayah.items():
            with self.subTest(ayah=f"{surah}:{ayah}"):
                rows = self.bridge.get_ayah_group_table(surah, ayah)
                self.assertIsNotNone(adapter._reference_index_mismatch(_reference(surah, ayah), rows))
                self.assertIsNone(adapter._reference_index_mismatch(self._index_form(surah, ayah), rows))
                self.assertEqual(int(rows["word"].tolist()[min(o["ref_start"], len(rows) - 1)]), o["word_index"])


class TestOverrideOnRealAligner(_RealAligner):
    def test_input_in_the_index_form_completes_without_a_proposal(self):
        for (surah, ayah), o in self.by_ayah.items():
            with self.subTest(ayah=f"{surah}:{ayah}"):
                res = self._align(surah, ayah, self._index_form(surah, ayah))
                self.assertEqual(res["status"], "COMPLETED")
                self.assertEqual(res["raw_operations_count"], 0)
                self.assertEqual(res["operations_count"], 0)
                self.assertTrue(res["index_override"]["applied"])
                self.assertEqual(res["index_override"]["word_index"], o["word_index"])
                self.assertEqual(res["index_override"]["kind"], o["kind"])
                self.assertEqual(len(res["index_override"]["affected_words"]), 1)
                self.assertEqual(res["index_override"]["moved_count"], 0)

    def test_input_in_the_current_reference_form_is_not_proposed(self):
        # for the taa marbuta ayahs this is the stop with a silent haa, as the reference has it
        for (surah, ayah), o in self.by_ayah.items():
            with self.subTest(ayah=f"{surah}:{ayah}"):
                res = self._align(surah, ayah, _reference(surah, ayah))
                self.assertEqual(res["status"], "COMPLETED")
                self.assertEqual(res["operations_count"], 0)
                self.assertGreater(res["index_override"]["moved_count"], 0)
                self.assertEqual({s["reason"] for s in res["out_of_scope_signals"]}, {"INDEX_OVERRIDE"})
                self.assertEqual(
                    {s["index_override"]["word_index"] for s in res["out_of_scope_signals"]}, {o["word_index"]})

    def test_an_error_in_another_word_stays_proposed(self):
        for (surah, ayah), o in self.by_ayah.items():
            with self.subTest(ayah=f"{surah}:{ayah}"):
                words = [int(w) for w in self.bridge.get_ayah_group_table(surah, ayah)["word"].tolist()]
                groups = self._index_form(surah, ayah)
                drop = next(i for i, w in enumerate(words) if w != o["word_index"])
                res = self._align(surah, ayah, groups[:drop] + groups[drop + 1:])
                self.assertEqual(res["status"], "COMPLETED")
                self.assertGreater(res["operations_count"], 0)
                self.assertTrue(any(o["word_index"] not in op["affected_word_indices"] for op in res["operations"]))

    def test_an_ayah_without_override_records_it_unapplied(self):
        self.assertNotIn((112, 1), self.by_ayah)
        res = self._align(112, 1, _reference(112, 1))
        self.assertEqual(res["status"], "COMPLETED")
        self.assertEqual(res["index_override"], {
            "index_overrides_sha256": adapter._index_overrides()["sha256"],
            "applied": False,
        })

    def test_a_mismatch_without_override_stays_blocked(self):
        without = {**adapter._index_overrides(), "by_ayah": {}}
        with mock.patch.object(adapter, "_index_overrides", return_value=without):
            for surah, ayah in self.by_ayah:
                with self.subTest(ayah=f"{surah}:{ayah}"):
                    res = self._align(surah, ayah, self._index_form(surah, ayah))
                    self.assertEqual(res["status"], "BLOCKED_ALIGNMENT")
                    self.assertEqual(res["error_code"], "REFERENCE_INDEX_MISMATCH")

    def test_another_index_fingerprint_blocks(self):
        with mock.patch.object(adapter, "_ph_index_sha256", return_value="0" * 64):
            res = self._align(88, 4, self._index_form(88, 4))
        self.assertEqual(res["error_code"], "INDEX_OVERRIDE_STALE")
        self.assertEqual(res["stale"], "PH_INDEX_SHA256")

    def test_changed_reference_groups_block(self):
        cache = adapter._index_overrides()
        changed = {**cache["by_ayah"][(88, 4)], "ref_groups_cps": ["0621"]}
        with mock.patch.object(adapter, "_index_overrides", return_value={**cache, "by_ayah": {(88, 4): changed}}):
            res = self._align(88, 4, self._index_form(88, 4))
        self.assertEqual(res["error_code"], "INDEX_OVERRIDE_STALE")
        self.assertEqual(res["stale"], "REFERENCE_GROUPS")

    def test_an_operation_reaching_another_word_stays_proposed_and_flagged(self):
        o = self.by_ayah[(88, 4)]
        record = types.SimpleNamespace(
            display_type="replace",
            word_index=o["word_index"] - 1,
            affected_word_indices=[o["word_index"] - 1, o["word_index"]],
            derived_substitution=None,
            ref_groups=[],
            pred_groups=[],
            word_uthmani_span=None,
            confidence=None,
            confidence_source=None,
            ref_group_anchor=[o["ref_start"] - 1, o["ref_start"] + 1],
        )

        class _OneRecord:
            def __init__(self, bridge=None):
                pass

            def align_ayah_global_baseline(self, **_):
                return [record]

        with mock.patch.object(adapter, "SirajAlignmentBaselineV4", _OneRecord):
            res = self._align(88, 4, self._index_form(88, 4))
        self.assertEqual(res["operations_count"], 1)
        self.assertTrue(res["operations"][0]["index_override_partial"])
        self.assertEqual(res["index_override"]["partial_count"], 1)
        self.assertEqual(res["index_override"]["moved_count"], 0)


class TestOverrideHelpers(unittest.TestCase):
    def test_route_by_word(self):
        rec = lambda words: types.SimpleNamespace(affected_word_indices=words)  # noqa: E731
        self.assertEqual(adapter._index_override_route(rec([3]), 3), "MOVED")
        self.assertEqual(adapter._index_override_route(rec([2, 3]), 3), "PARTIAL")
        self.assertIsNone(adapter._index_override_route(rec([2]), 3))
        self.assertIsNone(adapter._index_override_route(rec([]), 3))

    def test_waqf_windows_shift_past_the_override(self):
        # one group replaced by two: windows after it move by one, a window touching it is left
        override = {"ref_start": 10, "ref_end": 11, "replacement_cps": ["0001", "0002"]}
        windows = [
            {"ref_window": [2, 5]},
            {"ref_window": [12, 14]},
            {"ref_window": [9, 11]},
            {"outcome": "NO_PHONETIC_DIFFERENCE"},
        ]
        adapter._shift_windows_past_override(windows, override)
        self.assertEqual(windows, [
            {"ref_window": [2, 5]},
            {"ref_window": [13, 15]},
            {"ref_window": [9, 11], "outcome": "OVERLAPS_INDEX_OVERRIDE"},
            {"outcome": "NO_PHONETIC_DIFFERENCE"},
        ])


if __name__ == "__main__":
    unittest.main()
