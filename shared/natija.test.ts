import { describe, expect, it } from "vitest";
import { longestWords, measure, realisticVerdict, worstAyah, worstVerdict } from "../scripts/qiyasNatija";
import { RESULTS_FILE_BYTES, RESULTS_NAME_PATTERN, RESULTS_OVERHEAD_BYTES } from "./istiqbalConst";
import {
  buildSealedResults,
  openResults,
  padResultsContent,
  RESULTS_CAPACITY_BYTES,
  RESULTS_LENGTH_PREFIX_BYTES,
  resultsName,
  sealResults,
  unpadResultsContent,
} from "./natija";
import { buildResultsContent, RESULTS_NOTE_MAX_CHARS, type ReviewedRow, toResultItem, utcDate } from "./natijaMuhtawa";
import { generateSecret } from "./rabitKhass";

// الأسرار في الذاكرة وحدها
const day = (d: number) => new Date(Date.UTC(2026, 10, d, 9, 30, 0));

function row(over: Partial<ReviewedRow> = {}): ReviewedRow {
  return {
    surahNumber: 1,
    ayahNumber: 2,
    teacherReviewJson: {
      session_kind: "real",
      sheikh_confidence: "probable",
      teacher_alias: "alias_of_sheikh",
      device_id: "device_of_sheikh",
      codebook_version: "v3.0",
      annotations: [
        { word_index: 1, word_text: "w1", annotation_unit: "WORD", error_code: "jali_chg_haraka", error_label_ar: "تغيير — حركة", scope: "JALI", jali_degree: "tanbih", extra: "not_copied" },
        { word_index: -1, annotation_unit: "SESSION", error_code: "khafi_x", error_label_ar: "خفي", scope: "KHAFI" },
      ],
    },
    teacherComment: "ملاحظة الشيخ",
    reviewedAt: day(18),
    ...over,
  };
}

describe("the results content", () => {
  it("carries the allowed fields only: no AI output, no name, no sheikh alias, device or confidence", () => {
    const withMore = { ...row(), aiSuggestionJson: { secret_ai: 1 }, studentName: "kunya_of_student", submissionUid: "sub_x" } as ReviewedRow;
    const item = toResultItem(withMore);
    expect(item).toEqual({
      surah: 1,
      ayah: 2,
      reviewedAt: "2026-11-18",
      note: "ملاحظة الشيخ",
      noteCut: false,
      marks: [
        { scope: "JALI", code: "jali_chg_haraka", label: "تغيير — حركة", degree: "tanbih", word: 1, wordText: "w1" },
        { scope: "KHAFI", code: "khafi_x", label: "خفي", degree: null, word: null, wordText: null },
      ],
    });
    const text = JSON.stringify(buildResultsContent([withMore], day(19), RESULTS_CAPACITY_BYTES));
    for (const absent of ["secret_ai", "kunya_of_student", "sub_x", "alias_of_sheikh", "device_of_sheikh", "probable", "sheikh_confidence", "session_kind", "codebook_version", "not_copied"]) {
      expect(text.includes(absent), absent).toBe(false);
    }
  });

  it("a submission marked as a test, or not yet reviewed, is left out", () => {
    expect(toResultItem(row({ teacherReviewJson: { session_kind: "dev_test", annotations: [] } }))).toBeNull();
    expect(toResultItem(row({ reviewedAt: null }))).toBeNull();
    expect(buildResultsContent([row({ teacherReviewJson: { session_kind: "dev_test", annotations: [] } })], day(19), RESULTS_CAPACITY_BYTES).items).toEqual([]);
  });

  it("the note is cut at the limit, with the cut mark, and an empty note is none", () => {
    const exact = "ش".repeat(RESULTS_NOTE_MAX_CHARS);
    expect(toResultItem(row({ teacherComment: exact }))).toMatchObject({ note: exact, noteCut: false });
    expect(toResultItem(row({ teacherComment: `${exact}زيادة` }))).toMatchObject({ note: exact, noteCut: true });
    expect(toResultItem(row({ teacherComment: "  " }))).toMatchObject({ note: null, noteCut: false });
    expect(toResultItem(row({ teacherComment: null }))).toMatchObject({ note: null, noteCut: false });
  });

  it("the newest first; what does not fit is the oldest, and is counted", () => {
    const rows = [row({ reviewedAt: day(10), ayahNumber: 1 }), row({ reviewedAt: day(12), ayahNumber: 3 }), row({ reviewedAt: day(11), ayahNumber: 2 })];
    const all = buildResultsContent(rows, day(19), RESULTS_CAPACITY_BYTES);
    expect(all.items.map((item) => item.ayah)).toEqual([3, 2, 1]);
    expect(all.dropped).toBe(0);
    const oneItem = new TextEncoder().encode(JSON.stringify(buildResultsContent(rows.slice(1, 2), day(19), RESULTS_CAPACITY_BYTES))).length;
    const small = buildResultsContent(rows, day(19), oneItem + 5);
    expect(small.items.map((item) => item.ayah)).toEqual([3]);
    expect(small.dropped).toBe(2);
  });
});

describe("the fixed size", () => {
  it("is 64 KiB, as Omar decided, and its capacity follows from the file layout", () => {
    expect(RESULTS_FILE_BYTES).toBe(64 * 1024);
    expect(RESULTS_CAPACITY_BYTES).toBe(RESULTS_FILE_BYTES - RESULTS_OVERHEAD_BYTES - RESULTS_LENGTH_PREFIX_BYTES);
    expect(measure().fileBytes).toBe(RESULTS_FILE_BYTES);
  });

  it("the measured count of worst-case verdicts goes in whole, one more drops the oldest, and the file is the fixed size", async () => {
    const sizing = measure();
    const worst = worstAyah();
    expect(worst.words).toHaveLength(sizing.worst.words);
    expect(sizing.worst.fit).toBeGreaterThan(0);
    const rows = (n: number) => Array.from({ length: n }, (_, k) => worstVerdict(worst.surah, worst.ayah, worst.words, new Date(day(28).getTime() - k * 86_400_000)));
    const whole = await buildSealedResults(rows(sizing.worst.fit), generateSecret(), day(29));
    expect(whole.content.items).toHaveLength(sizing.worst.fit);
    expect(whole.content.dropped).toBe(0);
    expect(whole.file.length).toBe(RESULTS_FILE_BYTES);
    const over = buildResultsContent(rows(sizing.worst.fit + 1), day(29), RESULTS_CAPACITY_BYTES);
    expect(over.items).toHaveLength(sizing.worst.fit);
    expect(over.dropped).toBe(1);
    expect(over.items[over.items.length - 1].reviewedAt).toBe(utcDate(new Date(day(28).getTime() - (sizing.worst.fit - 1) * 86_400_000)));
  });

  it("the measured count of realistic verdicts (three marks, a hundred-letter note) goes in whole, and one more does not", () => {
    const sizing = measure();
    const words = longestWords();
    expect(sizing.realistic.marks).toBe(3);
    expect(sizing.realistic.noteChars).toBe(100);
    const rows = (n: number) => Array.from({ length: n }, (_, k) => realisticVerdict(words, new Date(day(28).getTime() - k * 86_400_000)));
    const one = toResultItem(realisticVerdict(words, day(28)))!;
    expect(one.marks).toHaveLength(3);
    expect(Array.from(one.note!)).toHaveLength(100);
    expect(buildResultsContent(rows(sizing.realistic.fit), day(29), RESULTS_CAPACITY_BYTES).dropped).toBe(0);
    expect(buildResultsContent(rows(sizing.realistic.fit + 1), day(29), RESULTS_CAPACITY_BYTES).dropped).toBe(1);
  });
});

describe("the sealed file", () => {
  it("the name is derived from the secret, the same each time, and differs between secrets", async () => {
    const a = generateSecret();
    const b = generateSecret();
    const name = await resultsName(a);
    expect(name).toMatch(RESULTS_NAME_PATTERN);
    expect(await resultsName(a)).toBe(name);
    expect(await resultsName(b)).not.toBe(name);
    await expect(resultsName("short")).rejects.toMatchObject({ code: "BAD_SECRET" });
  });

  it("opens with its secret to the same content, and is the same size empty or full", async () => {
    const secret = generateSecret();
    const content = buildResultsContent([row()], day(19), RESULTS_CAPACITY_BYTES);
    const sealed = await sealResults(content, secret);
    expect(sealed.name).toBe(await resultsName(secret));
    expect(sealed.file.length).toBe(RESULTS_FILE_BYTES);
    expect(await openResults(sealed.file, secret)).toEqual(content);
    const empty = await sealResults(buildResultsContent([], day(19), RESULTS_CAPACITY_BYTES), secret);
    expect(empty.file.length).toBe(RESULTS_FILE_BYTES);
    // متجه تهيئة جديد كل مرة: الملف نفسه لا يتكرر
    expect(Buffer.from((await sealResults(content, secret)).file).equals(Buffer.from(sealed.file))).toBe(false);
  });

  it("another secret, or any changed byte, does not open it", async () => {
    const secret = generateSecret();
    const { file } = await sealResults(buildResultsContent([row()], day(19), RESULTS_CAPACITY_BYTES), secret);
    await expect(openResults(file, generateSecret())).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    const expected: Record<number, string> = { 0: "BAD_MAGIC", 4: "BAD_VERSION" };
    for (const at of [0, 4, 5, 16, 17, 1000, Math.floor(file.length / 2), file.length - 17, file.length - 1]) {
      const changed = new Uint8Array(file);
      changed[at] ^= 0x01;
      await expect(openResults(changed, secret), `byte ${at}`).rejects.toMatchObject({ code: expected[at] ?? "DECRYPT_FAILED" });
    }
    await expect(openResults(file.subarray(0, file.length - 1), secret)).rejects.toMatchObject({ code: "BAD_SIZE" });
  });

  it("the padding is checked, and content larger than the file is refused", () => {
    const padded = padResultsContent(buildResultsContent([row()], day(19), RESULTS_CAPACITY_BYTES));
    expect(unpadResultsContent(padded).items).toHaveLength(1);
    const dirty = new Uint8Array(padded);
    dirty[dirty.length - 1] = 1;
    expect(() => unpadResultsContent(dirty)).toThrow();
    const huge = { v: 1, builtAt: "2026-11-19T00:00:00Z", dropped: 0, items: [{ ...toResultItem(row())!, note: "x".repeat(RESULTS_CAPACITY_BYTES) }] };
    expect(() => padResultsContent(huge)).toThrow();
  });
});
