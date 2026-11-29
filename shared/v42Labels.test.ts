import { describe, expect, it } from "vitest";
import { JALI_BUTTONS } from "./jaliCodebook";
import {
  BOUNDARY_CORRECTED_NOTE_AR,
  isBoundaryCorrected,
  opDetailAr,
  opLabelAr,
  opTypeLabelAr,
  v42DisplayOperations,
} from "./v42Labels";

describe("opLabelAr and opDetailAr", () => {
  const replace = (jali_code: string, replace_kind: string) => ({ display_type: "replace", jali_code, replace_kind });

  it("names a classified replace with the codebook label", () => {
    expect(opLabelAr(replace("jali_del_letter", "SHADDA_DROPPED"))).toBe("نقص — حرف");
    expect(opLabelAr(replace("jali_add_letter", "SHADDA_ADDED"))).toBe("زيادة — حرف");
    expect(opLabelAr(replace("jali_chg_haraka", "HARAKA_CHANGED"))).toBe("تغيير — حركة");
    expect(opLabelAr(replace("jali_add_haraka", "HARAKA_ADDED"))).toBe("زيادة — حركة");
    expect(opLabelAr(replace("jali_del_haraka", "HARAKA_DROPPED"))).toBe("نقص — حركة");
    expect(opLabelAr(replace("jali_chg_letter", "LETTER_CHANGED"))).toBe("تغيير — حرف");
  });

  it("takes every label from the codebook itself", () => {
    for (const button of JALI_BUTTONS) {
      expect(opLabelAr({ display_type: "replace", jali_code: button.code })).toBe(button.label_ar);
    }
  });

  it("shows the shadda detail beside the code only", () => {
    expect(opDetailAr(replace("jali_del_letter", "SHADDA_DROPPED"))).toBe("تخفيف المشدَّد");
    expect(opDetailAr(replace("jali_add_letter", "SHADDA_ADDED"))).toBe("تشديد المخفَّف");
    expect(opDetailAr(replace("jali_chg_letter", "LETTER_CHANGED"))).toBeNull();
    expect(opDetailAr(replace("jali_chg_haraka", "HARAKA_CHANGED"))).toBeNull();
  });

  it("falls back to the operation type without a known code", () => {
    expect(opLabelAr({ display_type: "replace" })).toBe("إبدال");
    expect(opLabelAr({ display_type: "replace", jali_code: "jali_05" })).toBe("إبدال");
    expect(opLabelAr({ display_type: "replace", jali_code: 7 })).toBe("إبدال");
    expect(opLabelAr({ display_type: "insert", jali_code: "jali_del_letter" })).toBe("زيادة");
    expect(opLabelAr(null)).toBe("");
    expect(opDetailAr({ display_type: "replace", replace_kind: "SHADDA_DROPPED" })).toBeNull();
    expect(opDetailAr({ display_type: "replace", jali_code: "jali_05", replace_kind: "SHADDA_DROPPED" })).toBeNull();
    expect(opDetailAr(undefined)).toBeNull();
  });
});

describe("opTypeLabelAr", () => {
  it("names the three V4.2 operations in Arabic", () => {
    expect(opTypeLabelAr("replace")).toBe("إبدال");
    expect(opTypeLabelAr("insert")).toBe("زيادة");
    expect(opTypeLabelAr("delete")).toBe("نقص");
  });

  it("shows an unknown type as it is", () => {
    expect(opTypeLabelAr("other")).toBe("other");
    expect(opTypeLabelAr(undefined)).toBe("");
  });
});

describe("v42DisplayOperations", () => {
  const raw = [{ display_type: "insert" }, { display_type: "delete" }];
  const corrected = [
    { display_type: "replace", boundary_corrected: true },
    { display_type: "replace", boundary_corrected: true },
  ];

  it("shows the corrected operations when they are present", () => {
    expect(v42DisplayOperations({ operations: raw, operations_corrected: corrected })).toBe(corrected);
  });

  it("shows the raw operations of an alignment saved before the layer", () => {
    expect(v42DisplayOperations({ operations: raw })).toBe(raw);
  });

  it("shows nothing without operations", () => {
    expect(v42DisplayOperations(undefined)).toEqual([]);
    expect(v42DisplayOperations({ status: "BLOCKED_ALIGNMENT" })).toEqual([]);
  });
});

describe("isBoundaryCorrected", () => {
  it("marks only an entry the layer corrected", () => {
    expect(isBoundaryCorrected({ boundary_corrected: true })).toBe(true);
    expect(isBoundaryCorrected({ boundary_corrected: "true" })).toBe(false);
    expect(isBoundaryCorrected({})).toBe(false);
    expect(isBoundaryCorrected(null)).toBe(false);
  });

  it("carries the note as Omar wrote it", () => {
    expect(BOUNDARY_CORRECTED_NOTE_AR).toBe("عُرض إبدالًا لأن المطابقة عبرت حدّ الكلمة");
  });
});
