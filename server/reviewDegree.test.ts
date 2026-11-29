import { describe, expect, it } from "vitest";
import { reviewDataSchema } from "./routers";
import { JALI_BUTTONS, JALI_CODEBOOK_VERSION, LEGACY_JALI_CODES } from "@shared/jaliCodebook";
import { KHAFI_CODE_VALUES } from "@shared/khafiSignals";

const base = {
  sheikh_confidence: "certain",
  session_kind: "real",
  codebook_version: JALI_CODEBOOK_VERSION,
  teacher_alias: "teacher-01",
  device_id: "device-01",
};

function jaliError(extra: Record<string, unknown>) {
  return { word_index: 0, word_text: "الكلمة", annotation_unit: "WORD", error_code: "jali_chg_letter", error_label_ar: "تغيير — حرف", scope: "JALI", ...extra };
}

describe("JALI degree gate", () => {
  it("rejects a JALI error annotation without jali_degree", () => {
    const result = reviewDataSchema.safeParse({ ...base, annotations: [jaliError({})] });
    expect(result.success).toBe(false);
  });

  it("accepts radd and tanbih", () => {
    expect(reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ jali_degree: "radd" })] }).success).toBe(true);
    expect(reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ jali_degree: "tanbih" })] }).success).toBe(true);
  });

  it("rejects an unknown jali_degree value", () => {
    expect(reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ jali_degree: "khafif" })] }).success).toBe(false);
  });

  it("rejects the legacy jali_01 to jali_07 codes in new reviews, even with a degree", () => {
    expect(LEGACY_JALI_CODES).toHaveLength(7);
    for (const code of LEGACY_JALI_CODES) {
      const result = reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ error_code: code, jali_degree: "radd" })] });
      expect(result.success).toBe(false);
    }
  });

  it("accepts each of the nine v3.0 codes with a degree", () => {
    for (const button of JALI_BUTTONS) {
      const result = reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ error_code: button.code, error_label_ar: button.label_ar, jali_degree: "radd" })] });
      expect(result.success).toBe(true);
    }
  });

  it("rejects each of the nine v3.0 codes without a degree", () => {
    for (const button of JALI_BUTTONS) {
      const result = reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ error_code: button.code, error_label_ar: button.label_ar })] });
      expect(result.success).toBe(false);
    }
  });

  it("rejects an unknown JALI code that is outside the accepted list", () => {
    expect(reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ error_code: "jali_99", jali_degree: "radd" })] }).success).toBe(false);
  });

  it("rejects a codebook_version other than the current constant", () => {
    expect(reviewDataSchema.safeParse({ ...base, codebook_version: "v2.1", annotations: [jaliError({ jali_degree: "radd" })] }).success).toBe(false);
  });

  it("defaults a missing codebook_version to the current constant", () => {
    const { codebook_version: _omitted, ...withoutVersion } = base;
    const result = reviewDataSchema.safeParse({ ...withoutVersion, annotations: [jaliError({ jali_degree: "radd" })] });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.codebook_version).toBe(JALI_CODEBOOK_VERSION);
  });

  it("accepts each khafi code of shared/khafiCodes.json beside a JALI judgment", () => {
    for (const code of KHAFI_CODE_VALUES) {
      const khafi = { word_index: 1, word_text: "الكلمة", annotation_unit: "WORD", error_code: code, error_label_ar: "خفي", scope: "KHAFI" };
      const result = reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ jali_degree: "radd" }), khafi] });
      expect(result.success).toBe(true);
    }
  });

  it("rejects an unknown khafi code in a new review", () => {
    const khafi = { word_index: 1, word_text: "الكلمة", annotation_unit: "WORD", error_code: "khafi_99", error_label_ar: "خفي", scope: "KHAFI" };
    expect(reviewDataSchema.safeParse({ ...base, annotations: [jaliError({ jali_degree: "radd" }), khafi] }).success).toBe(false);
  });

  it("still accepts a clean session jali_00 without jali_degree", () => {
    const result = reviewDataSchema.safeParse({
      ...base,
      annotations: [
        { word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION", error_code: "jali_00", error_label_ar: "لا خطأ", scope: "JALI" },
      ],
    });
    expect(result.success).toBe(true);
  });
});
