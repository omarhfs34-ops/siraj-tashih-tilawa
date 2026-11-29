import { describe, expect, it } from "vitest";
import { AYAH_TEXTS_SURAHS } from "./ayahTexts";
import indexOverrides from "./indexOverrides.json";

// بصمة الفهرس الذي وُلّدت منه المداخل، كما في توليد 2026-10-29. ولا يُقرأ الفهرس هنا:
// مطابقة الملف للفهرس في server/test_v42_override_index_real.py، وأمرها اليدوي scripts/build_index_overrides.py --check
const PH_INDEX_SHA256 = "9943638a680d2ee922da5dc9c0ecee1200fff4395905c5270d6df06a83dcb5cb";
const CODE_POINTS = /^[0-9A-F]{4}(\+[0-9A-F]{4})*$/;

const key = (o: { surah: number; ayah: number }) => `${o.surah}:${o.ayah}`;

describe("indexOverrides.json", () => {
  it("records the index fingerprint it was generated from, with zero-based positions", () => {
    expect(indexOverrides.index.sha256).toBe(PH_INDEX_SHA256);
    expect(indexOverrides.ref_group_base).toBe(0);
    expect(indexOverrides.word_index_base).toBe(0);
  });

  it("has one override for each of the eight ayahs that differ from the index, and none unresolved", () => {
    expect(indexOverrides.overrides.map(key)).toEqual(["79:11", "82:19", "83:3", "83:31", "88:4", "88:11", "89:28", "98:2"]);
    expect(indexOverrides.unresolved).toEqual([]);
  });

  it("finds the five taa marbuta ayahs by rule and gives the other three as explicit entries with their result file", () => {
    const byRule = indexOverrides.overrides.filter((o) => o.source.type === "RULE");
    expect(byRule.map(key)).toEqual(["79:11", "88:4", "88:11", "89:28", "98:2"]);
    expect(new Set(byRule.map((o) => o.kind))).toEqual(new Set(["TAA_MARBUTA_TANWEEN_FATH_WAQF"]));
    const explicit = indexOverrides.overrides.filter((o) => o.source.type === "EXPLICIT");
    expect(explicit.map((o) => [key(o), o.kind])).toEqual([
      ["82:19", "MADD_BEFORE_FINAL_WAQF_DROPPED"],
      ["83:3", "HAMZA_VOWEL_DROPPED"],
      ["83:31", "EXTRA_MADD_GROUP"],
    ]);
    for (const o of explicit) {
      expect(o.source.result_file).toMatch(/_ai\.json$/);
      expect(o.source.execution_timestamp).toMatch(/^2026-10-29T/);
    }
  });

  it("holds code points only, never letters", () => {
    const groups = indexOverrides.overrides.flatMap((o) => [...o.ref_groups_cps, ...o.replacement_cps]);
    expect(groups.filter((g) => !CODE_POINTS.test(g))).toEqual([]);
  });

  it("places every override word inside its ayah, reporting positions only", () => {
    const outside = indexOverrides.overrides
      .filter(({ surah, ayah, word_index }) => {
        const text = AYAH_TEXTS_SURAHS.find((s) => s.id === surah)?.ayahs[ayah - 1];
        if (text === undefined) return true;
        return !Number.isInteger(word_index) || word_index < 0 || word_index >= text.split(" ").length;
      })
      .map(key);
    expect(outside).toEqual([]);
  });

  it("puts the taa marbuta override on the last word of its ayah", () => {
    const notLast = indexOverrides.overrides
      .filter((o) => o.kind === "TAA_MARBUTA_TANWEEN_FATH_WAQF")
      .filter(({ surah, ayah, word_index }) => {
        const text = AYAH_TEXTS_SURAHS.find((s) => s.id === surah)?.ayahs[ayah - 1] ?? "";
        return word_index !== text.split(" ").length - 1;
      })
      .map(key);
    expect(notLast).toEqual([]);
  });
});
