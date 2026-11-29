import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { AYAH_TEXTS_SOURCE, AYAH_TEXTS_SURAHS, getAyahText, SURAH_LIST } from "./ayahTexts";
import baseline from "./ayahTexts.baseline.json";

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

// بصمات الآيات المحفوظة قبل التوسيع: تغيّر أي نص منها يُخرج الجلسات القديمة من القياس
describe("frozen ayah baseline", () => {
  it("keeps the package version and data fingerprint the baseline was frozen with", () => {
    expect(AYAH_TEXTS_SOURCE.package).toBe(baseline.source.package);
    expect(AYAH_TEXTS_SOURCE.version).toBe(baseline.source.version);
    expect(AYAH_TEXTS_SOURCE.data_file).toBe(baseline.source.data_file);
    expect(AYAH_TEXTS_SOURCE.data_sha256).toBe(baseline.source.data_sha256);
  });

  it("keeps every frozen ayah text unchanged, reporting positions only", () => {
    expect(baseline.ayahs).toHaveLength(baseline.ayah_count);
    const changed = baseline.ayahs
      .filter(({ surah, ayah, sha256: frozen }) => {
        const text = getAyahText(surah, ayah);
        return text === null || sha256(text) !== frozen;
      })
      .map(({ surah, ayah }) => `${surah}:${ayah}`);
    expect(changed).toEqual([]);
  });
});

// سور صفحة الطالب بترتيب عرضها، كما في scripts/build_ayah_texts.py: الفاتحة، ثم جزء عمّ بترتيب المصحف
const STUDENT_SURAH_IDS = [1, ...Array.from({ length: 37 }, (_, i) => 78 + i)];

const isArabicLetter = (ch: string) => /\p{L}/u.test(ch) && /\p{Script=Arabic}/u.test(ch);

describe("ayahTexts.json", () => {
  it("records the source package, its version and the data file fingerprint", () => {
    expect(AYAH_TEXTS_SOURCE.package).toBe("quran_transcript");
    expect(AYAH_TEXTS_SOURCE.version.length).toBeGreaterThan(0);
    expect(AYAH_TEXTS_SOURCE.api).toBe("Aya(surah, ayah).get().uthmani");
    expect(AYAH_TEXTS_SOURCE.data_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("contains al-Fatiha then Juz Amma in mushaf order", () => {
    expect(AYAH_TEXTS_SURAHS.map((surah) => surah.id)).toEqual(STUDENT_SURAH_IDS);
  });

  it("has an Arabic letter in every space-separated word, reporting positions only", () => {
    const letterless: string[] = [];
    for (const surah of AYAH_TEXTS_SURAHS) {
      surah.ayahs.forEach((text, ayahIndex) => {
        text.split(" ").forEach((word, wordIndex) => {
          if (![...word].some(isArabicLetter)) letterless.push(`${surah.id}:${ayahIndex + 1}:${wordIndex}`);
        });
      });
    }
    expect(letterless).toEqual([]);
  });

  it("has every ayah of each surah, as counted by the source", () => {
    for (const surah of AYAH_TEXTS_SURAHS) {
      expect(surah.name.trim().length).toBeGreaterThan(0);
      expect(surah.ayah_count_from_source).toBeGreaterThan(0);
      expect(surah.ayahs).toHaveLength(surah.ayah_count_from_source);
    }
  });

  it("has no empty ayah and no placeholder phrase", () => {
    for (const surah of AYAH_TEXTS_SURAHS) {
      for (const text of surah.ayahs) {
        expect(text.trim().length).toBeGreaterThan(0);
        expect(text).not.toMatch(/آية\s*\d+\s*من سورة/);
      }
    }
  });

  it("derives the student surah list (name and ayah count) from the file", () => {
    expect(SURAH_LIST).toEqual(AYAH_TEXTS_SURAHS.map((surah) => ({ id: surah.id, name: surah.name, ayahs: surah.ayahs.length })));
  });

  it("returns the ayah text by surah and ayah number, and null outside the file", () => {
    for (const surah of AYAH_TEXTS_SURAHS) {
      expect(getAyahText(surah.id, 1)).toBe(surah.ayahs[0]);
      expect(getAyahText(surah.id, surah.ayahs.length)).toBe(surah.ayahs[surah.ayahs.length - 1]);
      expect(getAyahText(surah.id, 0)).toBeNull();
      expect(getAyahText(surah.id, surah.ayahs.length + 1)).toBeNull();
    }
    expect(getAyahText(2, 1)).toBeNull();
  });
});
