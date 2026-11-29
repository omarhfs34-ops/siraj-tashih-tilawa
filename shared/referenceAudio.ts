// رقم الآية في المصحف كله، وعنوان تلاوة القارئ لها.
// عدد آيات كل سورة من ayahCounts.json، المولَّد بـ scripts/build_ayah_texts.py --write-counts من Aya() في quran_transcript؛
// لا رقم مكتوب باليد. والعنصر الأول من القائمة للسورة الأولى.
import ayahCountsData from "./ayahCounts.json";

export const AYAH_COUNTS: readonly number[] = ayahCountsData.ayah_counts;

export const REFERENCE_AUDIO_BASE = "https://cdn.islamic.network/quran/audio/128/ar.alafasy/";

// يبدأ من 1 عند أول آية في المصحف؛ null إن خرجت السورة أو الآية عن الحدود
export function globalAyahNumber(surah: number, ayah: number): number | null {
  if (!Number.isInteger(surah) || !Number.isInteger(ayah)) return null;
  if (surah < 1 || surah > AYAH_COUNTS.length) return null;
  if (ayah < 1 || ayah > AYAH_COUNTS[surah - 1]) return null;
  let before = 0;
  for (let i = 0; i < surah - 1; i++) before += AYAH_COUNTS[i];
  return before + ayah;
}

export function referenceAudioUrl(surah: number, ayah: number): string | null {
  const n = globalAyahNumber(surah, ayah);
  return n === null ? null : `${REFERENCE_AUDIO_BASE}${n}.mp3`;
}
