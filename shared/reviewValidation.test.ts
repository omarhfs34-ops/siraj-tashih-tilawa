import { describe, expect, it } from "vitest";
import { hasCleanSessionAnnotation, hasJaliJudgment, requiresCleanSessionConfirmation, withSourceWordTexts } from "./reviewValidation";

describe("clean JALI session confirmation", () => {
  it("recognizes only a session-level jali_00 annotation", () => {
    expect(hasCleanSessionAnnotation([
      { scope: "JALI", error_code: "jali_00", annotation_unit: "SESSION", word_index: -1 },
    ])).toBe(true);
    expect(hasCleanSessionAnnotation([
      { scope: "JALI", error_code: "jali_00", annotation_unit: "WORD", word_index: 0 },
    ])).toBe(false);
    expect(hasCleanSessionAnnotation([
      { scope: "KHAFI", error_code: "jali_00", annotation_unit: "SESSION", word_index: -1 },
    ])).toBe(false);
  });

  it("requires explicit confirmation before saving a clean-session review", () => {
    const annotation = [{ scope: "JALI", error_code: "jali_00", annotation_unit: "SESSION", word_index: -1 }];
    expect(requiresCleanSessionConfirmation(annotation, false)).toBe(true);
    expect(requiresCleanSessionConfirmation(annotation, true)).toBe(false);
    expect(requiresCleanSessionConfirmation([], false)).toBe(false);
  });

  it("does not block ordinary word-level JALI or KHAFI reviews", () => {
    expect(requiresCleanSessionConfirmation([
      { scope: "JALI", error_code: "jali_05", annotation_unit: "WORD", word_index: 2 },
    ], false)).toBe(false);
    expect(requiresCleanSessionConfirmation([
      { scope: "KHAFI", error_code: "khafi_ghonna", annotation_unit: "WORD", word_index: 2 },
    ], false)).toBe(false);
  });
});

describe("mandatory JALI judgment", () => {
  it("accepts jali_00 or any JALI error, and rejects KHAFI-only or empty reviews", () => {
    expect(hasJaliJudgment([{ scope: "JALI", error_code: "jali_00", annotation_unit: "SESSION", word_index: -1 }])).toBe(true);
    expect(hasJaliJudgment([{ scope: "JALI", error_code: "jali_05", annotation_unit: "WORD", word_index: 2 }])).toBe(true);
    expect(hasJaliJudgment([{ scope: "KHAFI", error_code: "khafi_ghonna", annotation_unit: "WORD", word_index: 2 }])).toBe(false);
    expect(hasJaliJudgment([])).toBe(false);
  });
});

describe("word text from the saved ayah text", () => {
  const ayahText = "قلم كتاب دفتر";

  it("ignores the word text sent by the browser and takes it by word_index from 0", () => {
    const result = withSourceWordTexts([
      { word_index: 0, word_text: "نص من المتصفح", annotation_unit: "WORD" },
      { word_index: 2, annotation_unit: "WORD" },
    ], ayahText);
    expect(result.map((annotation) => annotation.word_text)).toEqual(["قلم", "دفتر"]);
  });

  it("rejects the whole review when a word_index is outside the ayah", () => {
    expect(() => withSourceWordTexts([
      { word_index: 0, annotation_unit: "WORD" },
      { word_index: 3, annotation_unit: "WORD" },
    ], ayahText)).toThrow(/word_index 3 is outside the ayah/);
    expect(() => withSourceWordTexts([{ word_index: -1, annotation_unit: "WORD" }], ayahText)).toThrow(/outside the ayah/);
  });

  it("keeps a session-level annotation with word_index -1 as it is", () => {
    const session = { word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION" };
    expect(withSourceWordTexts([session], ayahText)).toEqual([session]);
  });
});
