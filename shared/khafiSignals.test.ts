import { describe, expect, it } from "vitest";
import { KHAFI_CODE_VALUES, KHAFI_MADD_TYPE_LABELS_AR, KHAFI_SIGNALS_TITLE_AR, khafiSignals, machineKhafiSignals } from "./khafiSignals";

// الكلمات هنا رموز بديلة لا نص قرآني
const signal = (extra: Record<string, unknown>) => ({
  code: "khafi_madd",
  madd_type: "MONFASEL",
  word_index: 1,
  affected_words: ["w1"],
  ref_group_index: 7,
  ref_value: 4,
  student_value: 2,
  source: "MADD_LENGTH_VARIANT",
  ...extra,
});
const alignment = (signals: unknown[], status = "COMPLETED") => ({ status, khafi_signals: { version: 1, signals } });

describe("khafi codes", () => {
  it("are the four codes the sheikh records, in their order", () => {
    expect(KHAFI_CODE_VALUES).toEqual(["khafi_qalqala", "khafi_ghonna", "khafi_tafkheem", "khafi_madd"]);
  });

  it("name the madd types of the khafi log, with leen", () => {
    expect(Object.keys(KHAFI_MADD_TYPE_LABELS_AR)).toEqual(["NATURAL", "MONFASEL", "MOTTASEL", "AARED", "LAZIM", "LEEN"]);
  });

  it("title the teacher page section", () => {
    expect(KHAFI_SIGNALS_TITLE_AR).toBe("للاستئناس: إشارات من اللحن الخفي");
  });
});

describe("khafiSignals", () => {
  it("lists each signal with its word, its label and both values", () => {
    expect(khafiSignals(alignment([signal({}), signal({ madd_type: "AARED", word_index: 5, affected_words: ["w5"] })]))).toEqual([
      { code: "khafi_madd", label: "زمن المدود — منفصل", maddType: "MONFASEL", wordIndex: 1, words: ["w1"], refValue: 4, studentValue: 2 },
      { code: "khafi_madd", label: "زمن المدود — عارض", maddType: "AARED", wordIndex: 5, words: ["w5"], refValue: 4, studentValue: 2 },
    ]);
  });

  it("returns nothing for a blocked alignment, an older result without the log, or no result", () => {
    expect(khafiSignals(alignment([signal({})], "BLOCKED_ALIGNMENT"))).toEqual([]);
    expect(khafiSignals({ status: "COMPLETED", operations: [] })).toEqual([]);
    expect(khafiSignals(null)).toEqual([]);
  });

  it("skips a signal with an unknown code or without a whole-number word index", () => {
    expect(khafiSignals(alignment([signal({ code: "khafi_99" }), signal({ word_index: "1" }), signal({ word_index: -1 })]))).toEqual([]);
  });
});

describe("machineKhafiSignals", () => {
  it("returns the stored signals of a completed alignment unchanged, for the archive", () => {
    const stored = [signal({})];
    expect(machineKhafiSignals({ candidate_proposal: { v42_alignment: alignment(stored) } })).toEqual(stored);
    expect(machineKhafiSignals({ candidate_proposal: { v42_alignment: alignment(stored, "BLOCKED_ALIGNMENT") } })).toEqual([]);
    expect(machineKhafiSignals(null)).toEqual([]);
  });
});
