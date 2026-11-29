#!/usr/bin/env python3
"""Madd length filter and khafi signals in v42_alignment_adapter, on the real V4.2 aligner and ph_index.

Needs SIRAJ_REPRO_ROOT. A missing aligner, index, codes file or fixture fails; only a missing fixtures folder skips.
Named to sort after test_v42_madd_aarid_filter.py, which must import the adapter first with its stub.
Student input is built from the reference groups; no text or phonemes are written here, only lengths.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import unittest
from collections import Counter
from pathlib import Path
from unittest import mock

SERVER_DIR = Path(__file__).resolve().parent
AYAH_TEXTS = SERVER_DIR.parent / "shared" / "ayahTexts.json"
FIXTURE_83_31 = SERVER_DIR / "test_fixtures" / "sub_E8P7FyfI8C_ai.json"
sys.path.insert(0, str(SERVER_DIR))

import v42_alignment_adapter as adapter  # noqa: E402
from quran_transcript import Aya  # noqa: E402
from test_v42_waqf_filter import _joined, _parts  # noqa: E402

# found by the read-only labelling check of 2026-10-29 over the 571 ayahs of shared/ayahTexts.json
LABEL_COUNTS = {"NATURAL": 1220, "MONFASEL": 73, "MOTTASEL": 59, "AARED": 161, "LAZIM": 6, "LEEN": 7}
# leen groups: a repeated waw or yaa, labelled by varying the leen setting alone
LEEN_POSITIONS = [(90, 8, 12), (90, 9, 9), (90, 10, 10), (106, 1, 8), (106, 2, 17), (106, 3, 14), (106, 4, 23)]


def _real_v42():
    source = Path(os.environ["SIRAJ_REPRO_ROOT"]) / "source" / "siraj_alignment_baseline_v4_2.py"
    if not source.is_file():
        raise FileNotFoundError(f"V4.2 aligner missing: {source}")
    spec = importlib.util.spec_from_file_location("_real_v42_for_madd_tests", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _positions() -> list:
    surahs = json.loads(AYAH_TEXTS.read_text(encoding="utf-8"))["surahs"]
    return [(s["id"], n) for s in surahs for n in range(1, len(s["ayahs"]) + 1)]


def _reference(surah: int, ayah: int) -> list:
    return adapter._phoneme_groups(Aya(surah, ayah).get().uthmani)


class TestMaddLabels(unittest.TestCase):
    def test_every_ayah_is_labelled_with_the_known_counts(self):
        counts = Counter()
        for surah, ayah in _positions():
            labels = adapter._madd_labels(Aya(surah, ayah).get().uthmani, _reference(surah, ayah))
            self.assertIsNotNone(labels, f"{surah}:{ayah}")
            counts.update(label for label in labels if label is not None)
        self.assertEqual(dict(counts), LABEL_COUNTS)

    def test_natural_is_two_harakat_and_lazim_six(self):
        for surah, ayah in _positions():
            groups = _reference(surah, ayah)
            for group, label in zip(groups, adapter._madd_labels(Aya(surah, ayah).get().uthmani, groups)):
                if label == "NATURAL":
                    self.assertEqual(len(group), adapter.NATURAL_MADD_LEN)
                if label == "LAZIM":
                    self.assertEqual(len(group), adapter.LAZIM_MADD_LEN)

    def test_leen_groups_are_labelled_leen(self):
        for surah, ayah, i in LEEN_POSITIONS:
            with self.subTest(position=f"{surah}:{ayah}:{i}"):
                labels = adapter._madd_labels(Aya(surah, ayah).get().uthmani, _reference(surah, ayah))
                self.assertEqual(labels[i], "LEEN")

    def test_every_label_is_a_madd_type_of_the_codes_file(self):
        self.assertEqual(set(LABEL_COUNTS), adapter._khafi_codes()["madd_types"])


class _RealAligner(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.v42 = _real_v42()
        cls.bridge = cls.v42.VerifiedQuranBridge(ph_index_path=str(adapter.PH_INDEX_PATH))
        cls.overrides = adapter._index_overrides()["by_ayah"]

    def setUp(self):
        for name in ("VerifiedQuranBridge", "SirajAlignmentBaselineV4"):
            patcher = mock.patch.object(adapter, name, getattr(self.v42, name))
            patcher.start()
            self.addCleanup(patcher.stop)

    def _align(self, surah: int, ayah: int, groups: list) -> dict:
        return adapter.align_muaalem_to_v42(surah, ayah, "".join(groups))

    def _input(self, surah: int, ayah: int) -> list:
        # a correct reading as the model writes it: the index form where an override applies
        override = self.overrides.get((surah, ayah))
        groups = _reference(surah, ayah)
        return adapter._overridden_chunks(groups, override) if override else groups

    def _labels(self, surah: int, ayah: int) -> list:
        labels = adapter._madd_labels(Aya(surah, ayah).get().uthmani, _reference(surah, ayah))
        override = self.overrides.get((surah, ayah))
        if override:
            start, end = override["ref_start"], override["ref_end"]
            labels = labels[:start] + [None] * len(override["replacement_cps"]) + labels[end:]
        return labels

    def _secondary_in_words(self, surah: int, ayah: int, words: set) -> list:
        # (group index, madd type) of every labelled madd other than natural in these words
        rows = [int(w) for w in self.bridge.get_ayah_group_table(surah, ayah)["word"].tolist()]
        return [
            (i, label) for i, label in enumerate(self._labels(surah, ayah))
            if label not in (None, "NATURAL") and rows[i] in words
        ]

    def _with(self, surah: int, ayah: int, i: int, group: str | None) -> dict:
        groups = self._input(surah, ayah)
        groups = groups[:i] + ([group] if group is not None else []) + groups[i + 1:]
        return self._align(surah, ayah, groups)

    @staticmethod
    def _signals_at(res: dict, i: int) -> list:
        return [s for s in res["khafi_signals"]["signals"] if s["ref_group_index"] == i]


class TestMaddLengthOnRealAligner(_RealAligner):
    CASES = ((98, 5, {1}), (83, 31, {1, 2}))

    def _cases(self) -> list:
        found = []
        for surah, ayah, words in self.CASES:
            groups = self._secondary_in_words(surah, ayah, words)
            self.assertTrue(groups, f"no secondary madd in {surah}:{ayah} words {words}")
            found += [(surah, ayah, i, label) for i, label in groups]
        return found

    def test_the_cited_words_shortened_to_two_go_to_the_khafi_log(self):
        for surah, ayah, i, label in self._cases():
            with self.subTest(position=f"{surah}:{ayah}:{i}"):
                ref_g = self._input(surah, ayah)[i]
                res = self._with(surah, ayah, i, ref_g[0] * 2)
                self.assertEqual(res["status"], "COMPLETED")
                self.assertEqual(res["operations_count"], 0)
                (signal,) = self._signals_at(res, i)
                self.assertEqual(signal["code"], "khafi_madd")
                self.assertEqual(signal["madd_type"], label)
                self.assertEqual((signal["ref_value"], signal["student_value"]), (len(ref_g), 2))
                self.assertEqual(signal["source"], "MADD_LENGTH_VARIANT")

    def test_longer_with_no_upper_bound_goes_to_the_khafi_log(self):
        for surah, ayah, i, _ in self._cases():
            for n in (6, 9):
                with self.subTest(position=f"{surah}:{ayah}:{i}", length=n):
                    res = self._with(surah, ayah, i, self._input(surah, ayah)[i][0] * n)
                    self.assertEqual(res["operations_count"], 0)
                    self.assertEqual(self._signals_at(res, i)[0]["student_value"], n)

    def test_one_haraka_deletion_and_another_letter_stay_jali(self):
        for surah, ayah, i, _ in self._cases():
            ref_g = self._input(surah, ayah)[i]
            other = next(m for m in sorted(adapter.MADD_LETTERS) if m != ref_g[0])
            for label, group in (("one haraka", ref_g[0]), ("deleted", None), ("another letter", other * len(ref_g))):
                with self.subTest(position=f"{surah}:{ayah}:{i}", case=label):
                    res = self._with(surah, ayah, i, group)
                    self.assertGreater(res["operations_count"], 0)
                    self.assertEqual(self._signals_at(res, i), [])

    def test_natural_madd_lengthened_is_khafi_and_shortened_is_jali(self):
        labels = self._labels(98, 5)
        i = labels.index("NATURAL")
        letter = self._input(98, 5)[i][0]
        res = self._with(98, 5, i, letter * 4)
        self.assertEqual(res["operations_count"], 0)
        (signal,) = self._signals_at(res, i)
        self.assertEqual((signal["madd_type"], signal["ref_value"], signal["student_value"]), ("NATURAL", 2, 4))
        res = self._with(98, 5, i, letter)
        self.assertGreater(res["operations_count"], 0)
        self.assertEqual(self._signals_at(res, i), [])

    def test_aarid_at_the_end_longer_than_six_goes_to_the_khafi_log(self):
        groups = self._input(1, 5)
        i = len(groups) - 2
        res = self._with(1, 5, i, groups[i][0] * 8)
        self.assertEqual(res["operations_count"], 0)
        self.assertEqual({s["reason"] for s in res["out_of_scope_signals"]}, {"MADD_AARID_LENGTH_VARIANT"})
        (signal,) = res["khafi_signals"]["signals"]
        self.assertEqual((signal["madd_type"], signal["student_value"], signal["source"]), ("AARED", 8, "MADD_AARID_LENGTH_VARIANT"))

    def test_a_correct_reading_has_an_empty_log_also_with_an_override(self):
        for surah, ayah in ((98, 5), (1, 5), (88, 4), (83, 31)):
            with self.subTest(ayah=f"{surah}:{ayah}"):
                res = self._align(surah, ayah, self._input(surah, ayah))
                self.assertEqual(res["operations_count"], 0)
                self.assertEqual(res["khafi_signals"]["signals"], [])
                self.assertEqual(res["khafi_signals"]["madd_labels"], "COMPLETED")

    def test_the_index_override_word_is_not_in_the_log(self):
        res = self._align(88, 4, _reference(88, 4))
        self.assertGreater(res["index_override"]["moved_count"], 0)
        self.assertEqual(res["khafi_signals"]["signals"], [])


class TestWaqfAaridInTheLog(_RealAligner):
    def _mark_with_aarid(self) -> tuple:
        marks = json.loads((SERVER_DIR.parent / "shared" / "waqfMarks.json").read_text(encoding="utf-8"))["marks"]
        for m in marks:
            surah, ayah, i = m["surah"], m["ayah"], m["word_index"]
            if (surah, ayah) in self.overrides:
                continue
            words = Aya(surah, ayah).get().uthmani_words
            window = adapter._waqf_window(words, _reference(surah, ayah), i, m["mark"])
            if window.get("madd_at") is not None:
                return surah, ayah, i, len(_parts(surah, ayah, [i])[0]) - 2
        raise AssertionError("no waqf mark with a madd aarid")

    def test_waqf_form_length_is_not_logged(self):
        surah, ayah, i, _ = self._mark_with_aarid()
        res = self._align(surah, ayah, _joined(_parts(surah, ayah, [i])))
        self.assertEqual(res["operations_count"], 0)
        self.assertEqual(res["khafi_signals"]["signals"], [])

    def test_another_aarid_length_at_the_stop_is_logged_as_aarid(self):
        surah, ayah, i, k = self._mark_with_aarid()
        groups = _joined(_parts(surah, ayah, [i]))
        waqf_len = len(groups[k])
        for n in (2, 8):
            if n == waqf_len:
                continue
            with self.subTest(length=n):
                groups_n = groups[:k] + [groups[k][0] * n] + groups[k + 1:]
                res = self._align(surah, ayah, groups_n)
                self.assertEqual(res["operations_count"], 0)
                (signal,) = res["khafi_signals"]["signals"]
                self.assertEqual(signal["source"], "WAQF_AT_MARK")
                self.assertEqual(signal["madd_type"], "AARED")
                self.assertEqual(signal["word_index"], i)
                self.assertEqual((signal["ref_value"], signal["student_value"]), (waqf_len, n))


@unittest.skipUnless(FIXTURE_83_31.parent.is_dir(), "server/test_fixtures is not in this copy")
class TestRealRecording83_31(_RealAligner):
    def test_the_madd_differences_of_the_browser_test_go_to_the_khafi_log(self):
        if not FIXTURE_83_31.is_file():
            raise FileNotFoundError(f"fixture missing: {FIXTURE_83_31}")
        proposal = json.loads(FIXTURE_83_31.read_text(encoding="utf-8"))["candidate_proposal"]
        res = adapter.align_muaalem_to_v42(83, 31, proposal["student_output"]["predicted_phonemes"])
        self.assertEqual(res["status"], "COMPLETED")
        self.assertEqual(res["operations_count"], 0)
        found = sorted((s["word_index"], s["ref_value"], s["student_value"]) for s in res["khafi_signals"]["signals"])
        # stored in the fixture as two jali proposals in words 1 and 2 and one madd aarid in word 5
        self.assertEqual(found, [(1, 4, 2), (2, 4, 3), (5, 4, 3)])
        self.assertEqual({s["code"] for s in res["khafi_signals"]["signals"]}, {"khafi_madd"})


if __name__ == "__main__":
    unittest.main()
