#!/usr/bin/env python3
"""Word boundary correction of V4.2 operations, outside the frozen core.

A sound of one word is not matched with a sound of another word while an explanation of the same cost
stays inside the words. Two patterns of two consecutive operations are read as two replaces:

INSERT_EQUAL_DELETE: insert x, then the last group y of word A matches the student group after x,
then delete z, the first group of word B. Read as y to x in A, and z to y in B.

DELETE_EQUAL_INSERT: delete z, the last group of word A, then y, the first group of word B, matches
the student group in the place of z, then insert x after it. Read as z to y in A, and y to x in B.

Each needs x != y and y != z, so both readings cost two. The operations stay as V4.2 gave them;
the corrected list is kept beside them. Records without their raw operation are left as they are.
"""
from __future__ import annotations

BOUNDARY_CORRECTION_VERSION = 1
BOUNDARY_RULE = "NO_CROSS_WORD_MATCH_AT_EQUAL_COST"
INSERT_EQUAL_DELETE = "INSERT_EQUAL_DELETE"
DELETE_EQUAL_INSERT = "DELETE_EQUAL_INSERT"


def _single_raw(rec, kind: str):
    # the one raw operation of a record that V4.2 did not merge, or None
    if rec is None or getattr(rec, "display_type", None) != kind:
        return None
    if getattr(rec, "derived_substitution", False):
        return None
    raw = getattr(rec, "raw_operations", None)
    if not isinstance(raw, list) or len(raw) != 1 or raw[0].get("op") != kind:
        return None
    return tuple(raw[0]["ref_range"]), tuple(raw[0]["pred_range"])


def _candidate(a, b, ref: list, student: list):
    # (pattern, i, x, y, z): the reference groups i and i + 1 are the two groups across the boundary
    first, second = _single_raw(a, "insert"), _single_raw(b, "delete")
    if first is not None and second is not None:
        (r1, r2), (p1, p2) = first
        (s1, s2), (q1, q2) = second
        i = r1
        if r2 == i and p2 == p1 + 1 and (s1, s2) == (i + 1, i + 2) and (q1, q2) == (p1 + 2, p1 + 2):
            if i + 1 < len(ref) and p1 + 1 < len(student) and student[p1 + 1] == ref[i]:
                return INSERT_EQUAL_DELETE, i, student[p1], ref[i], ref[i + 1]
        return None
    first, second = _single_raw(a, "delete"), _single_raw(b, "insert")
    if first is not None and second is not None:
        (r1, r2), (p1, p2) = first
        (s1, s2), (q1, q2) = second
        i = r1
        if r2 == i + 1 and p2 == p1 and (s1, s2) == (i + 2, i + 2) and (q1, q2) == (p1 + 1, p1 + 2):
            if i + 1 < len(ref) and p1 + 1 < len(student) and student[p1] == ref[i + 1]:
                return DELETE_EQUAL_INSERT, i, student[p1 + 1], ref[i + 1], ref[i]
    return None


def _words_by_group(word_table) -> dict:
    by_group = {}
    for _, row in word_table.iterrows():
        span = (int(row["txt_start"]), int(row["txt_end"]))
        for g in range(int(row["group_start"]), int(row["group_end"])):
            by_group[g] = (int(row["word"]), span)
    return by_group


def _replace_entry(source: dict, word: int, span, words: list, ref_g: str, pred_g: str, pattern: str, sources: list) -> dict:
    return {
        "display_type": "replace",
        "word_index": word,
        "affected_word_indices": [word],
        "affected_words": [words[word]] if word < len(words) else [],
        "derived_substitution": False,
        "ref_groups": [ref_g],
        "pred_groups": [pred_g],
        "word_uthmani_span": span,
        "confidence": source.get("confidence"),
        "confidence_source": source.get("confidence_source"),
        "boundary_corrected": True,
        "boundary_pattern": pattern,
        "corrected_from": sources,
    }


def correct_boundary(records: list, entries: list, ref: list, student: list, word_table_fn, words: list) -> tuple[list, dict]:
    """records[k] is the V4.2 record behind entries[k], or None when the entry is not a record of its own.

    word_table_fn is called only when a candidate pair is found.
    """
    corrected, sources = [], []
    by_group = None
    k = 0
    while k < len(entries):
        found = _candidate(records[k], records[k + 1], ref, student) if k + 1 < len(entries) else None
        if found is not None:
            pattern, i, x, y, z = found
            if by_group is None:
                by_group = _words_by_group(word_table_fn())
            word_a, word_b = by_group.get(i), by_group.get(i + 1)
            if word_a is not None and word_b is not None and word_a[0] != word_b[0] and x != y and y != z:
                pair = [k, k + 1]
                if pattern == INSERT_EQUAL_DELETE:
                    first = (y, x)
                    second = (z, y)
                else:
                    first = (z, y)
                    second = (y, x)
                corrected.append(_replace_entry(entries[k], word_a[0], word_a[1], words, *first, pattern, pair))
                corrected.append(_replace_entry(entries[k + 1], word_b[0], word_b[1], words, *second, pattern, pair))
                sources.append({"pattern": pattern, "operations": pair})
                k += 2
                continue
        corrected.append(entries[k])
        k += 1
    return corrected, {
        "version": BOUNDARY_CORRECTION_VERSION,
        "rule": BOUNDARY_RULE,
        "applied": bool(sources),
        "corrected_count": len(sources),
        "sources": sources,
    }
