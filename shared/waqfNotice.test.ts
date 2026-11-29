import { describe, expect, it } from "vitest";
import { waqfNotices } from "./waqfNotice";

// الكلمات هنا رموز بديلة لا نص قرآني
const alignment = {
  status: "COMPLETED",
  waqf_filter: {
    applied: true,
    moved_count: 2,
    marks: [
      { word_index: 11, mark: "06D6", affected_words: ["w11"], outcome: "MOVED", moved_count: 1 },
      { word_index: 16, mark: "06DA", affected_words: ["w16"], outcome: "NO_OPERATIONS", moved_count: 0 },
      { word_index: 3, mark: "06DA", affected_words: [], outcome: "MOVED", moved_count: 1 },
    ],
  },
};

describe("waqfNotices", () => {
  it("lists only the marks whose stop was moved out of scope, with their word positions", () => {
    expect(waqfNotices(alignment)).toEqual([
      { wordIndex: 11, mark: "06D6", words: ["w11"] },
      { wordIndex: 3, mark: "06DA", words: [] },
    ]);
  });

  it("returns nothing for a blocked alignment, an older result without the filter, or no result", () => {
    expect(waqfNotices({ status: "BLOCKED_ALIGNMENT", operations: [] })).toEqual([]);
    expect(waqfNotices({ status: "COMPLETED", operations: [] })).toEqual([]);
    expect(waqfNotices(null)).toEqual([]);
    expect(waqfNotices(undefined)).toEqual([]);
  });

  it("ignores a moved mark without a whole-number word index", () => {
    expect(waqfNotices({ waqf_filter: { marks: [{ word_index: "11", mark: "06D6", outcome: "MOVED" }] } })).toEqual([]);
  });
});
