import { describe, expect, it } from "vitest";
import { AYAH_TEXTS_SURAHS } from "./ayahTexts";
import { AYAH_COUNTS, REFERENCE_AUDIO_BASE, globalAyahNumber, referenceAudioUrl } from "./referenceAudio";

// كل الحدود محسوبة من الملف المولَّد، لا مكتوبة باليد
const lastSurah = AYAH_COUNTS.length;
const total = AYAH_COUNTS.reduce((sum, n) => sum + n, 0);

describe("ayahCounts.json", () => {
  it("matches the ayah count of every surah in ayahTexts.json", () => {
    for (const surah of AYAH_TEXTS_SURAHS) {
      expect(AYAH_COUNTS[surah.id - 1]).toBe(surah.ayahs.length);
    }
  });
});

describe("globalAyahNumber", () => {
  it("is 1 for the first ayah of the first surah", () => {
    expect(globalAyahNumber(1, 1)).toBe(1);
  });

  it("is the total for the last ayah of the last surah", () => {
    expect(globalAyahNumber(lastSurah, AYAH_COUNTS[lastSurah - 1])).toBe(total);
  });

  it("puts the first ayah of each surah right after the last ayah of the one before", () => {
    for (let s = 2; s <= lastSurah; s++) {
      expect(globalAyahNumber(s, 1)).toBe((globalAyahNumber(s - 1, AYAH_COUNTS[s - 2]) as number) + 1);
    }
  });

  it("is null outside the bounds", () => {
    const outside: [number, number][] = [
      [0, 1],
      [lastSurah + 1, 1],
      [1, 0],
      [1, AYAH_COUNTS[0] + 1],
      [1.5, 1],
      [1, 1.5],
    ];
    for (const [s, a] of outside) expect(globalAyahNumber(s, a)).toBeNull();
  });
});

describe("referenceAudioUrl", () => {
  it("names the selected ayah, not the first ayah of the mushaf", () => {
    const url = referenceAudioUrl(80, 2);
    expect(url).toBe(`${REFERENCE_AUDIO_BASE}${globalAyahNumber(80, 2)}.mp3`);
    expect(url).not.toBe(referenceAudioUrl(1, 1));
  });

  it("is null outside the bounds", () => {
    expect(referenceAudioUrl(lastSurah + 1, 1)).toBeNull();
    expect(referenceAudioUrl(1, 0)).toBeNull();
  });
});
