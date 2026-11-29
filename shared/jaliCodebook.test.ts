import { describe, expect, it } from "vitest";
import {
  ACCEPTED_JALI_CODES,
  ACTIVE_JALI_BUTTONS,
  JALI_BUTTONS,
  JALI_BUTTON_COUNT_WITH_CLEAN_CONTROL,
  JALI_CODEBOOK_VERSION,
  JALI_DEGREE_LABELS_AR,
  JALI_DEGREE_VALUES,
  JALI_GRID,
  JALI_KIND_LABELS_AR,
  JALI_UNIT_LABELS_AR,
  LEGACY_JALI_BUTTONS,
  LEGACY_JALI_CODES,
} from "./jaliCodebook";

const NINE_CODES = [
  "jali_add_word", "jali_add_letter", "jali_add_haraka",
  "jali_del_word", "jali_del_letter", "jali_del_haraka",
  "jali_chg_word", "jali_chg_letter", "jali_chg_haraka",
];

describe("JALI button codebook v3.0", () => {
  it("pins the codebook version", () => {
    expect(JALI_CODEBOOK_VERSION).toBe("v3.0");
  });

  it("contains the nine error buttons plus the separate clean control", () => {
    expect(JALI_BUTTONS.map((button) => button.code)).toEqual(NINE_CODES);
    expect(ACTIVE_JALI_BUTTONS.map((button) => button.code)).toEqual(NINE_CODES);
    expect(JALI_BUTTON_COUNT_WITH_CLEAN_CONTROL).toBe(10);
  });

  it("labels every button as «<kind> — <unit>»", () => {
    for (const button of JALI_BUTTONS) {
      expect(button.label_ar).toBe(`${JALI_KIND_LABELS_AR[button.kind]} — ${JALI_UNIT_LABELS_AR[button.unit]}`);
    }
    expect(JALI_BUTTONS.find((button) => button.code === "jali_chg_haraka")?.label_ar).toBe("تغيير — حركة");
  });

  it("arranges the grid as 3×3: rows by kind, columns by unit", () => {
    expect(JALI_GRID).toHaveLength(3);
    expect(JALI_GRID.map((row) => row.map((button) => button.code))).toEqual([
      NINE_CODES.slice(0, 3),
      NINE_CODES.slice(3, 6),
      NINE_CODES.slice(6, 9),
    ]);
    expect(Object.values(JALI_KIND_LABELS_AR)).toEqual(["زيادة", "نقص", "تغيير"]);
    expect(Object.values(JALI_UNIT_LABELS_AR)).toEqual(["كلمة", "حرف", "حركة"]);
  });

  it("keeps the seven legacy codes and their Arabic labels unchanged", () => {
    expect(LEGACY_JALI_BUTTONS.map((button) => button.code)).toEqual([
      "jali_01", "jali_02", "jali_03", "jali_04", "jali_05", "jali_06", "jali_07",
    ]);
    expect(LEGACY_JALI_BUTTONS.map((button) => button.label_ar)).toEqual([
      "الخطأ",
      "التنبيه",
      "إبدال حرف بآخر",
      "الأحرف اللثوية",
      "عدم الإتيان بالشدة",
      "خطأ في اللام الشمسية والقمرية",
      "تحويل الحركة إلى مد",
    ]);
    expect(LEGACY_JALI_CODES).toEqual(LEGACY_JALI_BUTTONS.map((button) => button.code));
  });

  it("accepts only jali_00 and the nine codes, with no overlap with legacy codes", () => {
    expect(ACCEPTED_JALI_CODES).toEqual(["jali_00", ...NINE_CODES]);
    for (const code of LEGACY_JALI_CODES) expect(ACCEPTED_JALI_CODES).not.toContain(code);
    expect(LEGACY_JALI_CODES).not.toContain("jali_00");
  });

  it("defines the two JALI degrees with their Arabic labels", () => {
    expect(JALI_DEGREE_VALUES).toEqual(["radd", "tanbih"]);
    expect(JALI_DEGREE_LABELS_AR).toEqual({ radd: "رد", tanbih: "تنبيه" });
  });
});
