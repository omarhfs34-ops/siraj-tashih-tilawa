#!/usr/bin/env python3
"""Reference-vs-index guard on the real ph_index for every ayah in shared/ayahTexts.json.

Needs SIRAJ_REPRO_ROOT. A missing index or aligner file fails, it does not skip.
Prints and compares positions only, never text or phonemes.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
AYAH_TEXTS = SERVER_DIR.parent / "shared" / "ayahTexts.json"
AYAH_BASELINE = SERVER_DIR.parent / "shared" / "ayahTexts.baseline.json"
sys.path.insert(0, str(SERVER_DIR))

import v42_alignment_adapter as adapter  # noqa: E402
from quran_transcript import Aya, chunck_phonemes, quran_phonetizer  # noqa: E402

# found by the read-only pre-check of 2026-10-28 against ph_index sha256[:12] 9943638a680d
EXPECTED_MISMATCHES = {(79, 11), (82, 19), (83, 3), (83, 31), (88, 4), (88, 11), (89, 28), (98, 2)}


def _ayah_text_positions() -> list:
    # every (surah, ayah) the student page offers: a surah added later is checked here too
    surahs = json.loads(AYAH_TEXTS.read_text(encoding="utf-8"))["surahs"]
    return [(s["id"], n) for s in surahs for n in range(1, len(s["ayahs"]) + 1)]


def _frozen_positions() -> tuple:
    # the ayahs frozen before the Juz Amma expansion, with the count the baseline records
    baseline = json.loads(AYAH_BASELINE.read_text(encoding="utf-8"))
    return {(a["surah"], a["ayah"]) for a in baseline["ayahs"]}, baseline["ayah_count"]


def _real_bridge():
    # loaded under its own name, so a stub registered by another test module cannot replace it
    source = Path(os.environ["SIRAJ_REPRO_ROOT"]) / "source" / "siraj_alignment_baseline_v4_2.py"
    if not source.is_file():
        raise FileNotFoundError(f"V4.2 aligner missing: {source}")
    spec = importlib.util.spec_from_file_location("_real_siraj_alignment_baseline_v4_2", source)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.VerifiedQuranBridge(ph_index_path=str(adapter.PH_INDEX_PATH))


class TestReferenceIndexOnRealIndex(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        bridge = _real_bridge()
        cls.positions = _ayah_text_positions()
        cls.compared = set()
        cls.mismatches = set()
        for surah, ayah in cls.positions:
            aya = Aya(surah, ayah).get()
            chunks = chunck_phonemes(
                quran_phonetizer(aya.uthmani, adapter.MOSHAF_DEFAULT, remove_spaces=True).phonemes
            )
            rows = bridge.get_ayah_group_table(surah, ayah)
            cls.compared.add((surah, ayah))
            if adapter._reference_index_mismatch(chunks, rows) is not None:
                cls.mismatches.add((surah, ayah))

    def test_only_the_known_ayahs_of_the_ayah_file_mismatch(self):
        self.assertEqual(len(self.compared), len(self.positions))
        self.assertEqual(self.mismatches, EXPECTED_MISMATCHES)

    def test_every_ayah_frozen_before_the_expansion_matches_the_index(self):
        # positions from shared/ayahTexts.baseline.json, not from the ayah file, which now holds the expansion too
        frozen, frozen_count = _frozen_positions()
        self.assertEqual(len(frozen), frozen_count)
        self.assertEqual(frozen - self.compared, set())
        self.assertEqual(frozen & self.mismatches, set())


if __name__ == "__main__":
    unittest.main()
