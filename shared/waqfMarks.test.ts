import { describe, expect, it } from "vitest";
import { AYAH_TEXTS_SURAHS } from "./ayahTexts";
import waqfMarks from "./waqfMarks.json";

// بصمة ملف خضري الذي وُلّدت منه المواضع، كما في فحص 2026-10-28. ولا يُقرأ ملف خضري هنا:
// مطابقة الملف لمصدره أمر يدوي: scripts/build_waqf_marks.py --check
const KHDRY_SHA256 = "2ffe36cfa8420daa8ae9eabc94f4385e0b43eb4b04bd7cbb6094d4ad21bda0a5";

describe("waqfMarks.json", () => {
  it("records the khdry file fingerprint it was generated from", () => {
    expect(waqfMarks.source.sha256).toBe(KHDRY_SHA256);
    expect(waqfMarks.source.word_index_base).toBe(0);
  });

  it("has the 18 marks of al-Fatiha and Juz Amma", () => {
    expect(waqfMarks.marks).toHaveLength(18);
  });

  it("accepts salaa and jeem only, and every mark is one of them", () => {
    expect(waqfMarks.accepted_marks).toEqual(["06D6", "06DA"]);
    const others = waqfMarks.marks.filter((m) => !waqfMarks.accepted_marks.includes(m.mark));
    expect(others).toEqual([]);
  });

  it("places every mark inside its ayah, before the last word, reporting positions only", () => {
    const outside = waqfMarks.marks
      .filter(({ surah, ayah, word_index }) => {
        const text = AYAH_TEXTS_SURAHS.find((s) => s.id === surah)?.ayahs[ayah - 1];
        if (text === undefined) return true;
        return !Number.isInteger(word_index) || word_index < 0 || word_index >= text.split(" ").length - 1;
      })
      .map(({ surah, ayah, word_index }) => `${surah}:${ayah}:${word_index}`);
    expect(outside).toEqual([]);
  });
});
