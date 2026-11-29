#!/usr/bin/env python3
"""Replace classification in v42_alignment_adapter, on the real V4.2 aligner.

Needs SIRAJ_REPRO_ROOT. A missing aligner or index fails, it does not skip.
Named to sort after test_v42_madd_aarid_filter.py, which must import the adapter first with its stub.
The reference comes from Aya() and the phonetizer; the student input is built from it in code.
The letters come from the phonetic alphabet; no text or phonemes are written here.
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SERVER_DIR))

import v42_tasnif_ibdal as tasnif  # noqa: E402
from quran_transcript import alphabet as alph  # noqa: E402
from test_v42_madd_length_real import _RealAligner  # noqa: E402

ph = alph.phonetics
KAWTHAR, KAWTHAR_AYAH = 108, 1


def _only_group(groups: list, letter: str, repeated: bool) -> int:
    # the one group of this letter, repeated (more than once) or single
    found = [
        i for i, g in enumerate(groups)
        if (parts := tasnif.group_parts(g)) is not None and parts[0] == letter and (parts[1] > 1) == repeated
    ]
    if len(found) != 1:
        raise AssertionError(f"expected one group of U+{ord(letter):04X}, found {found}")
    return found[0]


class TestKawtharReal(_RealAligner):
    def _one_replace(self, student: list, k: int, ref: list) -> tuple[dict, dict]:
        res = self._align(KAWTHAR, KAWTHAR_AYAH, student)
        self.assertEqual(res["status"], "COMPLETED")
        self.assertEqual(len(res["operations"]), 1, res["operations"])
        raw, = res["operations"]
        self.assertEqual(
            (raw["display_type"], raw["ref_groups"], raw["pred_groups"]),
            ("replace", [ref[k]], [student[k]]),
        )
        self.assertNotIn("replace_kind", raw)
        self.assertNotIn("jali_code", raw)
        shown, = res["operations_corrected"]
        self.assertEqual({key: v for key, v in shown.items() if key not in ("replace_kind", "jali_code")}, raw)
        return res, shown

    def test_kawthar_1_shadda_noon_read_light_is_shadda_dropped(self):
        ref = self._input(KAWTHAR, KAWTHAR_AYAH)
        k = _only_group(ref, ph.noon, repeated=True)
        _, _, residual = tasnif.group_parts(ref[k])
        student = list(ref)
        student[k] = ph.noon + residual
        res, shown = self._one_replace(student, k, ref)
        self.assertEqual(shown["replace_kind"], tasnif.SHADDA_DROPPED)
        self.assertEqual(shown["jali_code"], "jali_del_letter")
        self.assertEqual(res["replace_classification"], {
            "version": tasnif.REPLACE_CLASSIFICATION_VERSION,
            "applied": True,
            "classified_count": 1,
            "counts": {tasnif.SHADDA_DROPPED: 1},
        })

    def test_kawthar_1_thaa_read_seen_is_letter_changed(self):
        ref = self._input(KAWTHAR, KAWTHAR_AYAH)
        k = _only_group(ref, ph.thaa, repeated=False)
        student = list(ref)
        student[k] = ref[k].replace(ph.thaa, ph.seen)
        _, shown = self._one_replace(student, k, ref)
        self.assertEqual((shown["replace_kind"], shown["jali_code"]), (tasnif.LETTER_CHANGED, "jali_chg_letter"))

    def test_kawthar_1_ayn_read_as_ikhfaa_is_letter_changed(self):
        ref = self._input(KAWTHAR, KAWTHAR_AYAH)
        k = _only_group(ref, ph.ayn, repeated=False)
        self.assertEqual(tasnif.group_parts(ref[k])[2], "")
        student = list(ref)
        student[k] = ph.noon_mokhfah * 3
        _, shown = self._one_replace(student, k, ref)
        self.assertEqual((shown["replace_kind"], shown["jali_code"]), (tasnif.LETTER_CHANGED, "jali_chg_letter"))

    def test_kawthar_1_read_correctly_classifies_nothing(self):
        res = self._align(KAWTHAR, KAWTHAR_AYAH, self._input(KAWTHAR, KAWTHAR_AYAH))
        self.assertEqual(res["operations_corrected"], [])
        self.assertFalse(res["replace_classification"]["applied"])
        self.assertEqual(res["replace_classification"]["classified_count"], 0)


if __name__ == "__main__":
    unittest.main()
