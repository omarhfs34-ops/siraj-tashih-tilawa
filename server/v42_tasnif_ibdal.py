#!/usr/bin/env python3
"""Replace classification of the V4.2 operations shown to the sheikh, outside the frozen core.

A shown replace of one reference group by one student group is named with the sheikh's jali codebook,
shared/jaliCodebook.ts. A group is one letter of the phonetic alphabet, repeated, then at most one
residual (quran_transcript chunck_phonemes). A shadda is the letter repeated, so a mushaddad letter is
two letters: dropping it is del_letter, adding it is add_letter (Omar's decision, 2026-11-23).

Left unnamed, shown as a replace: a repetition whose two sides are both above one (ghunna length),
a change in the repetition of a madd letter, of a sakin leen waw or yaa, or of an ikhfaa letter,
an ikhfaa letter against its own noon or meem (ikhfaa against izhar), a residual that is not a haraka,
and two differences at once. The operations stay as V4.2 gave them; the classified entries are copies.
"""
from __future__ import annotations

from quran_transcript import alphabet as alph

REPLACE_CLASSIFICATION_VERSION = 1
SHADDA_DROPPED = "SHADDA_DROPPED"
SHADDA_ADDED = "SHADDA_ADDED"
HARAKA_CHANGED = "HARAKA_CHANGED"
HARAKA_ADDED = "HARAKA_ADDED"
HARAKA_DROPPED = "HARAKA_DROPPED"
LETTER_CHANGED = "LETTER_CHANGED"

# codes of shared/jaliCodebook.ts
JALI_CODES = {
    SHADDA_DROPPED: "jali_del_letter",
    SHADDA_ADDED: "jali_add_letter",
    HARAKA_CHANGED: "jali_chg_haraka",
    HARAKA_ADDED: "jali_add_haraka",
    HARAKA_DROPPED: "jali_del_haraka",
    LETTER_CHANGED: "jali_chg_letter",
}

_ph = alph.phonetics
CORE = set(alph.phonetic_groups.core)
RESIDUALS = set(alph.phonetic_groups.residuals)
HARAKAT = set(alph.phonetic_groups.harakat)
MADD_LETTERS = {_ph.alif, _ph.waw_madd, _ph.yaa_madd}
LEEN_LETTERS = {_ph.waw, _ph.yaa}
IKHFAA_LETTERS = {_ph.noon_mokhfah, _ph.meem_mokhfah}
IKHFAA_PAIRS = {frozenset({_ph.noon_mokhfah, _ph.noon}), frozenset({_ph.meem_mokhfah, _ph.meem})}


def group_parts(group) -> tuple[str, int, str] | None:
    # (letter, repetition, residual), or None for anything that is not one group
    if not isinstance(group, str) or not group or group[0] not in CORE:
        return None
    letter = group[0]
    count = len(group) - len(group.lstrip(letter))
    rest = group[count:]
    if len(rest) > 1 or (rest and rest not in RESIDUALS):
        return None
    return letter, count, rest


def classify_groups(ref_g, pred_g) -> str | None:
    ref, pred = group_parts(ref_g), group_parts(pred_g)
    if ref is None or pred is None:
        return None
    (l1, n1, r1), (l2, n2, r2) = ref, pred
    if l1 != l2:
        if r1 != r2 or frozenset({l1, l2}) in IKHFAA_PAIRS:
            return None
        return LETTER_CHANGED
    if l1 in IKHFAA_LETTERS or l1 in MADD_LETTERS:
        return None
    if n1 != n2 and r1 == r2:
        if l1 in LEEN_LETTERS and r1 == "":
            return None
        if n1 > 1 and n2 == 1:
            return SHADDA_DROPPED
        if n1 == 1 and n2 > 1:
            return SHADDA_ADDED
        return None
    if n1 == n2 and r1 != r2:
        if r1 in HARAKAT and r2 in HARAKAT:
            return HARAKA_CHANGED
        if r1 == "" and r2 in HARAKAT:
            return HARAKA_ADDED
        if r1 in HARAKAT and r2 == "":
            return HARAKA_DROPPED
    return None


def classify_replaces(entries: list) -> tuple[list, dict]:
    """A copy of each classified entry carries replace_kind and jali_code; the other entries are kept as they are."""
    classified, counts = [], {}
    for entry in entries:
        kind = None
        ref_groups, pred_groups = entry.get("ref_groups"), entry.get("pred_groups")
        if (
            entry.get("display_type") == "replace"
            and isinstance(ref_groups, list) and len(ref_groups) == 1
            and isinstance(pred_groups, list) and len(pred_groups) == 1
        ):
            kind = classify_groups(ref_groups[0], pred_groups[0])
        if kind is None:
            classified.append(entry)
            continue
        classified.append({**entry, "replace_kind": kind, "jali_code": JALI_CODES[kind]})
        counts[kind] = counts.get(kind, 0) + 1
    return classified, {
        "version": REPLACE_CLASSIFICATION_VERSION,
        "applied": bool(counts),
        "classified_count": sum(counts.values()),
        "counts": counts,
    }
