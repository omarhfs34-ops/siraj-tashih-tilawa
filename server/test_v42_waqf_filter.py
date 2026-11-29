#!/usr/bin/env python3
"""Waqf filter in v42_alignment_adapter, on the real V4.2 aligner and ph_index.

Needs SIRAJ_REPRO_ROOT. A missing aligner, index or marks file fails, it does not skip.
Registers no stub module: the real aligner is loaded under its own name and patched into the
adapter only while each test runs, so test_v42_madd_aarid_filter.py still imports the adapter
first with its stub, and test_v42_reference_index_real.py is untouched.
Student input is built by the phonetizer; no text or phonemes are written here.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import sys
import unittest
from pathlib import Path
from unittest import mock

SERVER_DIR = Path(__file__).resolve().parent
WAQF_MARKS = SERVER_DIR.parent / "shared" / "waqfMarks.json"
sys.path.insert(0, str(SERVER_DIR))

import v42_alignment_adapter as adapter  # noqa: E402
from quran_transcript import Aya  # noqa: E402

# found by the read-only split check of 2026-10-28: stopping after these words gives the wasl phonemes
NO_PHONETIC_DIFFERENCE = {(83, 14, 0), (89, 17, 0), (104, 4, 0)}


def _real_v42():
    source = Path(os.environ["SIRAJ_REPRO_ROOT"]) / "source" / "siraj_alignment_baseline_v4_2.py"
    if not source.is_file():
        raise FileNotFoundError(f"V4.2 aligner missing: {source}")
    spec = importlib.util.spec_from_file_location("_real_v42_for_waqf_tests", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _marks() -> list:
    doc = json.loads(WAQF_MARKS.read_text(encoding="utf-8"))
    return [(m["surah"], m["ayah"], m["word_index"]) for m in doc["marks"]]


def _words(surah: int, ayah: int) -> list:
    return Aya(surah, ayah).get().uthmani_words


def _wasl_groups(surah: int, ayah: int) -> list:
    return adapter._phoneme_groups(Aya(surah, ayah).get().uthmani)


def _parts(surah: int, ayah: int, stops: list) -> list:
    # the ayah read in parts, stopping after each word index in stops
    words = _words(surah, ayah)
    bounds = [0] + [i + 1 for i in sorted(stops)] + [len(words)]
    return [adapter._phoneme_groups(" ".join(words[a:b])) for a, b in zip(bounds, bounds[1:])]


def _joined(parts: list) -> list:
    return [g for part in parts for g in part]


class _RealAligner(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.v42 = _real_v42()
        cls.marks = _marks()
        cls.changing = [m for m in cls.marks if m not in NO_PHONETIC_DIFFERENCE]
        # ayahs whose reference takes the index form at one word, see server/test_v42_override_index_real.py
        cls.overridden = set(adapter._index_overrides()["by_ayah"])

    def setUp(self):
        for name in ("VerifiedQuranBridge", "SirajAlignmentBaselineV4"):
            patcher = mock.patch.object(adapter, name, getattr(self.v42, name))
            patcher.start()
            self.addCleanup(patcher.stop)

    def _align(self, surah: int, ayah: int, groups: list) -> dict:
        return adapter.align_muaalem_to_v42(surah, ayah, "".join(groups))

    @staticmethod
    def _mark_outcome(res: dict, word_index: int) -> str:
        return next(m["outcome"] for m in res["waqf_filter"]["marks"] if m["word_index"] == word_index)

    def _aarid_marks(self) -> list:
        # (surah, ayah, word, index of the madd group in the waqf input) for windows carrying a madd aarid
        found = []
        for s, a, i in self.changing:
            window = adapter._waqf_window(_words(s, a), _wasl_groups(s, a), i, "06DA")
            if window["madd_at"] is not None:
                found.append((s, a, i, len(_parts(s, a, [i])[0]) - 2))
        return found


class TestWaqfFilterOnRealAligner(_RealAligner):
    def test_marks_without_phonetic_difference_are_the_known_three(self):
        found = {
            (s, a, i) for s, a, i in self.marks
            if adapter._waqf_window(_words(s, a), _wasl_groups(s, a), i, "06D6").get("outcome") == "NO_PHONETIC_DIFFERENCE"
        }
        self.assertEqual(found, NO_PHONETIC_DIFFERENCE)

    def test_waqf_at_each_changing_mark_is_moved(self):
        for s, a, i in self.changing:
            with self.subTest(position=f"{s}:{a}:{i}"):
                res = self._align(s, a, _joined(_parts(s, a, [i])))
                # the phonetizer input carries the current form at the override word as well
                expected = {"WAQF_AT_MARK", "INDEX_OVERRIDE"} if (s, a) in self.overridden else {"WAQF_AT_MARK"}
                self.assertEqual(res["status"], "COMPLETED")
                self.assertEqual(res["operations_count"], 0)
                self.assertTrue(res["waqf_filter"]["applied"])
                self.assertEqual(self._mark_outcome(res, i), "MOVED")
                self.assertEqual({sig["reason"] for sig in res["out_of_scope_signals"]}, expected)

    def test_wasl_at_each_changing_mark_is_untouched(self):
        for s, a, i in self.changing:
            with self.subTest(position=f"{s}:{a}:{i}"):
                res = self._align(s, a, _wasl_groups(s, a))
                if (s, a) in self.overridden:
                    self.assertEqual(res["operations_count"], 0)
                    self.assertEqual({sig["reason"] for sig in res["out_of_scope_signals"]}, {"INDEX_OVERRIDE"})
                else:
                    self.assertEqual(res["raw_operations_count"], 0)
                self.assertEqual(res["waqf_filter"]["moved_count"], 0)
                self.assertEqual(self._mark_outcome(res, i), "NO_OPERATIONS")

    def test_98_8_waqf_at_both_marks(self):
        stops = [i for s, a, i in self.marks if (s, a) == (98, 8)]
        self.assertEqual(len(stops), 2)
        res = self._align(98, 8, _joined(_parts(98, 8, stops)))
        self.assertEqual(res["operations_count"], 0)
        self.assertEqual([m["outcome"] for m in res["waqf_filter"]["marks"]], ["MOVED", "MOVED"])

    def test_madd_aarid_at_the_mark_accepts_every_length_2_to_6(self):
        cases = self._aarid_marks()
        self.assertTrue(cases)
        for s, a, i, k in cases:
            for n in range(2, 7):
                with self.subTest(position=f"{s}:{a}:{i}", length=n):
                    groups = _joined(_parts(s, a, [i]))
                    groups[k] = groups[k][0] * n
                    res = self._align(s, a, groups)
                    self.assertEqual(res["operations_count"], 0)
                    self.assertEqual(self._mark_outcome(res, i), "MOVED")

    def test_madd_aarid_at_the_mark_shortened_to_one_stays_jali(self):
        for s, a, i, k in self._aarid_marks():
            with self.subTest(position=f"{s}:{a}:{i}"):
                groups = _joined(_parts(s, a, [i]))
                groups[k] = groups[k][0]
                res = self._align(s, a, groups)
                self.assertGreater(res["operations_count"], 0)
                self.assertEqual(self._mark_outcome(res, i), "NOT_WAQF_FORM")

    def test_wrong_waqf_form_at_the_mark_stays_jali(self):
        # the stop is read with the last group of part one dropped
        for s, a, i in self.changing:
            with self.subTest(position=f"{s}:{a}:{i}"):
                parts = _parts(s, a, [i])
                res = self._align(s, a, parts[0][:-1] + _joined(parts[1:]))
                self.assertGreater(res["operations_count"], 0)
                self.assertNotEqual(self._mark_outcome(res, i), "MOVED")

    def test_stop_at_a_word_without_mark_is_untouched(self):
        marked = {i for s, a, i in self.marks if (s, a) == (98, 8)}
        whole = _wasl_groups(98, 8)
        for i in range(len(_words(98, 8)) - 1):
            if i not in marked and _joined(_parts(98, 8, [i])) != whole:
                break
        else:
            raise AssertionError("no unmarked word in 98:8 whose stop changes the phonemes")
        res = self._align(98, 8, _joined(_parts(98, 8, [i])))
        self.assertGreater(res["operations_count"], 0)
        self.assertEqual(res["waqf_filter"]["moved_count"], 0)

    def test_82_19_waqf_at_its_mark_with_the_index_form_at_the_end_is_moved(self):
        # the clean recording of 2026-10-29: stop at the mark, and the last word as the index has it
        (i,) = [i for s, a, i in self.marks if (s, a) == (82, 19)]
        override = adapter._index_overrides()["by_ayah"][(82, 19)]
        groups = _joined(_parts(82, 19, [i]))
        tail = len(groups) - (len(_wasl_groups(82, 19)) - override["ref_end"])
        head = tail - (override["ref_end"] - override["ref_start"])
        groups = groups[:head] + [adapter._from_cps(p) for p in override["replacement_cps"]] + groups[tail:]
        res = self._align(82, 19, groups)
        self.assertEqual(res["status"], "COMPLETED")
        self.assertEqual(res["operations_count"], 0)
        self.assertEqual(self._mark_outcome(res, i), "MOVED")
        self.assertEqual({sig["reason"] for sig in res["out_of_scope_signals"]}, {"WAQF_AT_MARK"})
        self.assertTrue(res["index_override"]["applied"])
        self.assertEqual(res["index_override"]["moved_count"], 0)

    def test_ayah_without_mark_has_an_empty_filter_record(self):
        self.assertNotIn((112, 1), {(s, a) for s, a, _ in self.marks})
        res = self._align(112, 1, _wasl_groups(112, 1))
        self.assertEqual(res["status"], "COMPLETED")
        self.assertIn("waqf_filter", res)
        self.assertEqual(res["waqf_filter"]["marks_checked"], 0)
        self.assertFalse(res["waqf_filter"]["applied"])
        self.assertEqual(res["waqf_filter"]["marks"], [])

    def test_filter_record_names_the_marks_file(self):
        res = self._align(98, 8, _wasl_groups(98, 8))
        self.assertEqual(res["waqf_filter"]["waqf_marks_sha256"], hashlib.sha256(WAQF_MARKS.read_bytes()).hexdigest())
        self.assertEqual(res["waqf_filter"]["marks_checked"], 2)


class TestOverlappingWindows(unittest.TestCase):
    def test_overlapping_windows_leave_both_and_are_recorded(self):
        windows = [
            {"word_index": 3, "mark": "06D6", "ref_window": [10, 12]},
            {"word_index": 4, "mark": "06DA", "ref_window": [11, 13]},
            {"word_index": 9, "mark": "06DA", "ref_window": [20, 21]},
        ]
        adapter._mark_overlapping_windows(windows)
        self.assertEqual(adapter._apply_waqf_filter([], [], windows), {})
        self.assertEqual(
            [w["outcome"] for w in windows],
            ["OVERLAPPING_WINDOWS", "OVERLAPPING_WINDOWS", "NO_OPERATIONS"],
        )


if __name__ == "__main__":
    unittest.main()
