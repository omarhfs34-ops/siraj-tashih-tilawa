// نصوص الآيات من ayahTexts.json، المولَّد بـ scripts/build_ayah_texts.py من Aya() في quran_transcript.
// لا نص قرآني مكتوب باليد؛ الاسم وعدد الآيات مشتقّان من الملف.
import ayahTextsData from "./ayahTexts.json";

export type AyahTextsSurah = { id: number; name: string; ayah_count_from_source: number; ayahs: string[] };

export const AYAH_TEXTS_SOURCE = ayahTextsData.source;

export const AYAH_TEXTS_SURAHS: readonly AyahTextsSurah[] = ayahTextsData.surahs;

export const SURAH_LIST = AYAH_TEXTS_SURAHS.map((surah) => ({ id: surah.id, name: surah.name, ayahs: surah.ayahs.length }));

export function getAyahText(surahId: number, ayahNumber: number): string | null {
  if (!Number.isInteger(ayahNumber) || ayahNumber < 1) return null;
  const surah = AYAH_TEXTS_SURAHS.find((item) => item.id === surahId);
  return surah?.ayahs[ayahNumber - 1] ?? null;
}

export function getSurahName(surahId: number): string | null {
  return AYAH_TEXTS_SURAHS.find((item) => item.id === surahId)?.name ?? null;
}
