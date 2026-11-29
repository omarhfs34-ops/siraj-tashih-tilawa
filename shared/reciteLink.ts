export type SurahOption = { id: number; ayahs: number };

export type ReciteLink =
  | { kind: "none" }
  | { kind: "valid"; surah: number; ayah: number }
  | { kind: "unavailable" };

const POSITIVE_INT = /^[1-9]\d*$/;

export function parseReciteLink(search: string, surahs: readonly SurahOption[]): ReciteLink {
  const q = new URLSearchParams(search);
  const rawSurah = q.get("surah");
  const rawAyah = q.get("ayah");
  if (rawSurah === null && rawAyah === null) return { kind: "none" };
  if (!POSITIVE_INT.test(rawSurah ?? "") || !POSITIVE_INT.test(rawAyah ?? "")) return { kind: "unavailable" };
  const surah = surahs.find((s) => s.id === Number(rawSurah));
  const ayah = Number(rawAyah);
  if (!surah || ayah > surah.ayahs) return { kind: "unavailable" };
  return { kind: "valid", surah: surah.id, ayah };
}

// رابط غير متاح يمنع التسجيل والرفع حتى يغيّر الطالب السورة أو الآية بنفسه
export function canRecord(link: ReciteLink, studentChangedSelection: boolean, ayahText: string | null): boolean {
  if (link.kind === "unavailable" && !studentChangedSelection) return false;
  return ayahText !== null;
}
