#!/usr/bin/env python3
"""Replace classification in v42_tasnif_ibdal, on made groups.

The groups are built from the phonetic alphabet of quran_transcript; no text or phonemes are written here.
"""
from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

SERVER_DIR = Path(__file__).resolve().parent
CODEBOOK = SERVER_DIR.parent / "shared" / "jaliCodebook.ts"
sys.path.insert(0, str(SERVER_DIR))

import v42_tasnif_ibdal as tasnif  # noqa: E402
from quran_transcript import alphabet as alph  # noqa: E402

ph = alph.phonetics
FATHA, KASRA, DAMA = ph.fatha, ph.kasra, ph.dama


def _replace(ref_g: str, pred_g: str, **extra) -> dict:
    return {"display_type": "replace", "word_index": 0, "ref_groups": [ref_g], "pred_groups": [pred_g], **extra}


class TestClassifyGroups(unittest.TestCase):
    def _kind(self, ref_g: str, pred_g: str):
        return tasnif.classify_groups(ref_g, pred_g)

    def test_shadda_dropped(self):
        self.assertEqual(self._kind(ph.noon * 4 + FATHA, ph.noon + FATHA), tasnif.SHADDA_DROPPED)
        self.assertEqual(self._kind(ph.lam * 2 + KASRA, ph.lam + KASRA), tasnif.SHADDA_DROPPED)

    def test_shadda_added(self):
        self.assertEqual(self._kind(ph.lam + FATHA, ph.lam * 2 + FATHA), tasnif.SHADDA_ADDED)

    def test_shadda_on_waw_with_haraka_is_named(self):
        self.assertEqual(self._kind(ph.waw * 2 + FATHA, ph.waw + FATHA), tasnif.SHADDA_DROPPED)

    def test_ghunna_length_with_both_sides_above_one_is_unnamed(self):
        self.assertIsNone(self._kind(ph.noon * 4 + FATHA, ph.noon * 2 + FATHA))
        self.assertIsNone(self._kind(ph.meem * 4 + FATHA, ph.meem * 3 + FATHA))

    def test_haraka_changed(self):
        self.assertEqual(self._kind(ph.baa + FATHA, ph.baa + KASRA), tasnif.HARAKA_CHANGED)

    def test_haraka_added(self):
        self.assertEqual(self._kind(ph.ayn, ph.ayn + FATHA), tasnif.HARAKA_ADDED)

    def test_haraka_dropped(self):
        self.assertEqual(self._kind(ph.kaf + DAMA, ph.kaf), tasnif.HARAKA_DROPPED)

    def test_letter_changed(self):
        self.assertEqual(self._kind(ph.thaa + FATHA, ph.seen + FATHA), tasnif.LETTER_CHANGED)

    def test_ikhfaa_letter_in_place_of_another_letter_is_letter_changed(self):
        self.assertEqual(self._kind(ph.ayn, ph.noon_mokhfah * 3), tasnif.LETTER_CHANGED)
        self.assertEqual(self._kind(ph.ayn, ph.meem_mokhfah * 3), tasnif.LETTER_CHANGED)

    def test_noon_mokhfah_against_noon_is_unnamed(self):
        self.assertIsNone(self._kind(ph.noon_mokhfah * 3, ph.noon))
        self.assertIsNone(self._kind(ph.noon, ph.noon_mokhfah * 3))

    def test_meem_mokhfah_against_meem_is_unnamed(self):
        self.assertIsNone(self._kind(ph.meem_mokhfah * 3, ph.meem))
        self.assertIsNone(self._kind(ph.meem, ph.meem_mokhfah * 3))

    def test_ikhfaa_letter_repetition_is_unnamed(self):
        self.assertIsNone(self._kind(ph.noon_mokhfah * 3, ph.noon_mokhfah))
        self.assertIsNone(self._kind(ph.meem_mokhfah * 3, ph.meem_mokhfah * 2))

    def test_madd_repetition_is_not_shadda(self):
        for letter in (ph.alif, ph.waw_madd, ph.yaa_madd):
            with self.subTest(letter=f"U+{ord(letter):04X}"):
                self.assertIsNone(self._kind(letter * 4, letter))
                self.assertIsNone(self._kind(letter * 2, letter * 4))

    def test_sakin_leen_repetition_is_not_shadda(self):
        for letter in (ph.waw, ph.yaa):
            with self.subTest(letter=f"U+{ord(letter):04X}"):
                self.assertIsNone(self._kind(letter, letter * 2))
                self.assertIsNone(self._kind(letter * 3, letter))

    def test_residual_that_is_not_a_haraka_is_unnamed(self):
        self.assertIsNone(self._kind(ph.daal + ph.qlqla, ph.daal))
        self.assertIsNone(self._kind(ph.daal + ph.qlqla, ph.daal + FATHA))

    def test_two_differences_at_once_are_unnamed(self):
        self.assertIsNone(self._kind(ph.noon * 4 + FATHA, ph.noon + KASRA))
        self.assertIsNone(self._kind(ph.thaa + FATHA, ph.seen + KASRA))

    def test_same_group_and_not_a_group_are_unnamed(self):
        self.assertIsNone(self._kind(ph.baa + FATHA, ph.baa + FATHA))
        self.assertIsNone(self._kind("x", ph.baa))
        self.assertIsNone(self._kind(ph.baa + FATHA + KASRA, ph.baa))
        self.assertIsNone(self._kind("", ph.baa))


class TestClassifyReplaces(unittest.TestCase):
    def test_classified_entry_is_a_copy_with_kind_and_code(self):
        entry = _replace(ph.noon * 4 + FATHA, ph.noon + FATHA, boundary_corrected=True)
        before = dict(entry)
        classified, record = tasnif.classify_replaces([entry])
        self.assertEqual(entry, before)
        self.assertIsNot(classified[0], entry)
        self.assertEqual(classified[0], {**before, "replace_kind": tasnif.SHADDA_DROPPED, "jali_code": "jali_del_letter"})
        self.assertEqual(record, {
            "version": tasnif.REPLACE_CLASSIFICATION_VERSION,
            "applied": True,
            "classified_count": 1,
            "counts": {tasnif.SHADDA_DROPPED: 1},
        })

    def test_unclassified_entries_are_kept_as_they_are(self):
        entries = [
            {"display_type": "insert", "ref_groups": [], "pred_groups": [ph.baa]},
            {"display_type": "delete", "ref_groups": [ph.baa], "pred_groups": []},
            _replace(ph.noon * 4 + FATHA, ph.noon * 2 + FATHA),
            {"display_type": "replace", "ref_groups": [ph.baa, ph.lam], "pred_groups": [ph.baa + FATHA, ph.lam]},
            {"display_type": "replace"},
        ]
        classified, record = tasnif.classify_replaces(entries)
        self.assertEqual(len(classified), len(entries))
        for got, entry in zip(classified, entries):
            self.assertIs(got, entry)
        self.assertEqual(record["classified_count"], 0)
        self.assertFalse(record["applied"])
        self.assertEqual(record["counts"], {})

    def test_order_and_counts(self):
        entries = [
            _replace(ph.thaa + FATHA, ph.seen + FATHA),
            {"display_type": "insert", "ref_groups": [], "pred_groups": [ph.baa]},
            _replace(ph.ayn, ph.noon_mokhfah * 3),
            _replace(ph.baa + FATHA, ph.baa + KASRA),
        ]
        classified, record = tasnif.classify_replaces(entries)
        self.assertEqual(
            [e.get("replace_kind") for e in classified],
            [tasnif.LETTER_CHANGED, None, tasnif.LETTER_CHANGED, tasnif.HARAKA_CHANGED],
        )
        self.assertIs(classified[1], entries[1])
        self.assertEqual(record["counts"], {tasnif.LETTER_CHANGED: 2, tasnif.HARAKA_CHANGED: 1})
        self.assertEqual(record["classified_count"], 3)

    def test_every_code_is_an_active_code_of_the_codebook(self):
        text = CODEBOOK.read_text(encoding="utf-8")
        start = text.index("export const JALI_BUTTONS")
        active = set(re.findall(r'code: "(jali_[a-z_]+)"', text[start:text.index("] as const", start)]))
        self.assertEqual(set(tasnif.JALI_CODES), {
            tasnif.SHADDA_DROPPED, tasnif.SHADDA_ADDED, tasnif.HARAKA_CHANGED,
            tasnif.HARAKA_ADDED, tasnif.HARAKA_DROPPED, tasnif.LETTER_CHANGED,
        })
        self.assertTrue(set(tasnif.JALI_CODES.values()) <= active)


if __name__ == "__main__":
    unittest.main()
