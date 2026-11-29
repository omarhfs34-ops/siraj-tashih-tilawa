import { describe, expect, it } from "vitest";
import { INDEX_OVERRIDE_NOTICE_AR, indexOverrideNotice } from "./indexOverrideNotice";

// الكلمات هنا رموز بديلة لا نص قرآني
const applied = {
  status: "COMPLETED",
  index_override: {
    index_overrides_sha256: "x",
    applied: true,
    kind: "TAA_MARBUTA_TANWEEN_FATH_WAQF",
    word_index: 2,
    affected_words: ["w2"],
    ref_window: [12, 14],
    moved_count: 0,
    partial_count: 0,
  },
};

describe("indexOverrideNotice", () => {
  it("returns the overridden word with its position, whether or not operations were moved", () => {
    expect(indexOverrideNotice(applied)).toEqual({ wordIndex: 2, kind: "TAA_MARBUTA_TANWEEN_FATH_WAQF", words: ["w2"] });
  });

  it("has one fixed text for every kind", () => {
    expect(INDEX_OVERRIDE_NOTICE_AR).toBe("لا تحكم الآلة على هذه الكلمة في هذه الآية، فاستمع إليها");
  });

  it("returns nothing when no override applies, the alignment is blocked, the result predates it, or there is no result", () => {
    expect(indexOverrideNotice({ status: "COMPLETED", index_override: { applied: false } })).toBeNull();
    expect(indexOverrideNotice({ ...applied, status: "BLOCKED_ALIGNMENT" })).toBeNull();
    expect(indexOverrideNotice({ status: "COMPLETED", operations: [] })).toBeNull();
    expect(indexOverrideNotice(null)).toBeNull();
    expect(indexOverrideNotice(undefined)).toBeNull();
  });

  it("ignores an override without a whole-number word index", () => {
    expect(indexOverrideNotice({ status: "COMPLETED", index_override: { applied: true, word_index: "2" } })).toBeNull();
    expect(indexOverrideNotice({ status: "COMPLETED", index_override: { applied: true, word_index: -1 } })).toBeNull();
  });
});
