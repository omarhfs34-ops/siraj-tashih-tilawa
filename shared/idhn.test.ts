import { describe, expect, it } from "vitest";
import { grantedByFor, type IdhnRecord, parseIdhnRecord, serializeIdhnRecord } from "./idhn";
import {
  IDHN_OWNER_ADULT_AR,
  IDHN_OWNER_MINOR_AR,
  IDHN_OWNER_QUESTION_AR,
  IDHN_SCOPE,
  IDHN_TEXT_AR,
  IDHN_TEXT_VERSION,
} from "./idhnConst";

const good = (over: Record<string, unknown> = {}): IdhnRecord =>
  ({
    v: 1,
    submissionUid: "sub_test0001",
    granted: true,
    scope: "SIRAJ_ONLY",
    grantedAt: "2026-11-22T00:00:00Z",
    textVersion: 1,
    minor: false,
    grantedBy: "SELF",
    source: "SHEIKH_RECORDED",
    audioFile: "sub_test0001.webm",
    audioSha256: "a".repeat(64),
    withdrawnAt: null,
    ...over,
  }) as IdhnRecord;

const refused = (over: Record<string, unknown>) => () => serializeIdhnRecord(good(over));

describe("the consent texts (Omar's, version 1)", () => {
  it("are Omar's words, letter for letter", () => {
    expect(IDHN_TEXT_VERSION).toBe(1);
    expect(IDHN_TEXT_AR).toBe(
      "أأذن أن يُحفظ تسجيلي هذا بعد حكم الشيخ، ليُستعمل في تعليم الآلة تصحيح التلاوة وقياس دقتها، داخل مشروع السراج وحده، ولا يُعطى لأحد. ولي أن أسحب إذني متى شئت بطلب إلى الشيخ، فيُحذف التسجيل.",
    );
    expect(`${IDHN_OWNER_QUESTION_AR} ${IDHN_OWNER_ADULT_AR} / ${IDHN_OWNER_MINOR_AR}`).toBe("صاحب الصوت: بالغ، وأنا صاحبه / صغير، وأنا وليّ أمره");
    expect(IDHN_SCOPE).toBe("SIRAJ_ONLY");
  });
});

describe("the consent record", () => {
  it("is written and read back as it was", () => {
    expect(parseIdhnRecord(serializeIdhnRecord(good()))).toEqual(good());
    const withdrawn = good({ withdrawnAt: "2026-11-23T10:11:12Z" });
    expect(parseIdhnRecord(serializeIdhnRecord(withdrawn))).toEqual(withdrawn);
  });

  it("the owner answer sets minor and grantedBy together", () => {
    expect(grantedByFor(false)).toBe("SELF");
    expect(grantedByFor(true)).toBe("GUARDIAN");
    expect(() => serializeIdhnRecord(good({ minor: true, grantedBy: "GUARDIAN" }))).not.toThrow();
    expect(refused({ minor: true, grantedBy: "SELF" })).toThrow();
    expect(refused({ minor: false, grantedBy: "GUARDIAN" })).toThrow();
  });

  it("refuses anything outside version 1 of the text, the Siraj scope, or a granted consent", () => {
    expect(refused({ textVersion: 2 })).toThrow();
    expect(refused({ scope: "SIRAJ_AND_OTHERS" })).toThrow();
    expect(refused({ granted: false })).toThrow();
    expect(refused({ v: 2 })).toThrow();
    expect(refused({ source: "SOMEWHERE" })).toThrow();
  });

  it("refuses a missing key or an extra one", () => {
    const { withdrawnAt: _dropped, ...missing } = good();
    expect(() => serializeIdhnRecord(missing as unknown as IdhnRecord)).toThrow();
    expect(refused({ kunya: "x" })).toThrow();
  });

  it("refuses bad times, ids, file names and hashes", () => {
    for (const grantedAt of ["2026-11-22", "2026-02-30T00:00:00Z", "2026-11-22T00:00:00.000Z"]) expect(refused({ grantedAt }), grantedAt).toThrow();
    expect(refused({ withdrawnAt: "yesterday" })).toThrow();
    expect(refused({ submissionUid: "../x" })).toThrow();
    for (const audioFile of ["sub_other0002.webm", "sub_test0001.mp3", "../sub_test0001.webm", "sub_test0001.webm.tmp"]) {
      expect(refused({ audioFile }), audioFile).toThrow();
    }
    for (const audioSha256 of ["A".repeat(64), "a".repeat(63)]) expect(refused({ audioSha256 })).toThrow();
  });

  it("refuses what is not JSON", () => {
    expect(() => parseIdhnRecord("not json")).toThrow();
  });
});
