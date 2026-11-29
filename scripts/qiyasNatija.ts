// يقيس كم حكمًا يسعه ملف النتائج بحجمه الثابت RESULTS_FILE_BYTES، في حالتين (قرار عمر، 2026-11-18):
// - أسوأ حال: كل كلمة في الآية عليها وسمان، جليّ بأطول رمز ووصف ودرجة، وخفيّ بأطول رمز ووصف،
//   وملاحظة بالحد كاملًا من حرف عربي واحد مكرر. ويُجرَّب على كل آية من السور المقبولة، ويُؤخذ أكبرها.
// - حكم واقعي: ثلاثة وسوم جليّة بأطول رمز ووصف ودرجة، على أطول ثلاث كلمات في السور المقبولة،
//   وملاحظة من مئة حرف من حرف عربي واحد مكرر.
// والعدّ بالدالة التي يبني بها السحب الملف، على سعته الحقيقية. نص الكلمات من shared/ayahTexts.json، ولا يُطبع منه شيء.
// التشغيل:
//   npx tsx scripts/qiyasNatija.ts

import path from "path";
import { fileURLToPath } from "url";
import { AYAH_TEXTS_SURAHS } from "../shared/ayahTexts";
import { RESULTS_FILE_BYTES } from "../shared/istiqbalConst";
import { JALI_BUTTONS, JALI_DEGREE_VALUES } from "../shared/jaliCodebook";
import { KHAFI_CODES } from "../shared/khafiSignals";
import { RESULTS_CAPACITY_BYTES } from "../shared/natija";
import { buildResultsContent, RESULTS_NOTE_MAX_CHARS, type ReviewedRow, toResultItem } from "../shared/natijaMuhtawa";

export const REALISTIC_MARKS = 3;
export const REALISTIC_NOTE_CHARS = 100;

const encoder = new TextEncoder();
const bytesOf = (text: string) => encoder.encode(text).length;
const DAY_MS = 86_400_000;
const BASE_DAY = new Date(Date.UTC(2026, 10, 18));

function longest<T>(items: readonly T[], size: (item: T) => number): T {
  return items.reduce((best, item) => (size(item) > size(best) ? item : best));
}

const JALI = longest(JALI_BUTTONS, (b) => bytesOf(b.code + b.label_ar));
const KHAFI = longest(KHAFI_CODES, (c) => bytesOf(c.code + c.label_ar));
const DEGREE = longest(JALI_DEGREE_VALUES, bytesOf);

const jaliMark = (index: number, word: string) =>
  ({ word_index: index, word_text: word, annotation_unit: "WORD", error_code: JALI.code, error_label_ar: JALI.label_ar, scope: "JALI", jali_degree: DEGREE });
const khafiMark = (index: number, word: string) =>
  ({ word_index: index, word_text: word, annotation_unit: "WORD", error_code: KHAFI.code, error_label_ar: KHAFI.label_ar, scope: "KHAFI" });

function verdict(surah: number, ayah: number, annotations: unknown[], noteChars: number, reviewedAt: Date): ReviewedRow {
  return {
    surahNumber: surah,
    ayahNumber: ayah,
    teacherReviewJson: { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "x", device_id: "x", annotations },
    teacherComment: "ش".repeat(noteChars),
    reviewedAt,
  };
}

// أسوأ حال على آية بعينها
export function worstVerdict(surah: number, ayah: number, words: readonly string[], reviewedAt: Date): ReviewedRow {
  return verdict(surah, ayah, words.flatMap((word, index) => [jaliMark(index, word), khafiMark(index, word)]), RESULTS_NOTE_MAX_CHARS, reviewedAt);
}

// الحكم الواقعي: ثلاثة وسوم على أطول ثلاث كلمات
export function realisticVerdict(words: readonly string[], reviewedAt: Date): ReviewedRow {
  return verdict(1, 1, words.slice(0, REALISTIC_MARKS).map((word, index) => jaliMark(index, word)), REALISTIC_NOTE_CHARS, reviewedAt);
}

function verdictBytes(row: ReviewedRow): number {
  const item = toResultItem(row);
  if (item === null) throw new Error("the measured verdict was left out");
  return bytesOf(JSON.stringify(item));
}

// كم حكمًا من هذا النوع يسعه الملف، بالدالة التي يبني بها السحب
export function fitCount(make: (reviewedAt: Date) => ReviewedRow): number {
  for (let count = 64; ; count *= 2) {
    const rows = Array.from({ length: count }, (_, k) => make(new Date(BASE_DAY.getTime() - k * DAY_MS)));
    const content = buildResultsContent(rows, BASE_DAY, RESULTS_CAPACITY_BYTES);
    if (content.dropped > 0) return content.items.length;
    if (count > 1_000_000) throw new Error("no limit reached");
  }
}

export type Sizing = {
  fileBytes: number;
  worst: { surah: number; ayah: number; words: number; marks: number; verdictBytes: number; fit: number };
  realistic: { marks: number; noteChars: number; verdictBytes: number; fit: number };
};

export function worstAyah(): { surah: number; ayah: number; words: string[] } {
  let worst: { surah: number; ayah: number; words: string[]; bytes: number } | null = null;
  for (const surah of AYAH_TEXTS_SURAHS) {
    for (let i = 0; i < surah.ayahs.length; i++) {
      const words = surah.ayahs[i].split(" ");
      const bytes = verdictBytes(worstVerdict(surah.id, i + 1, words, BASE_DAY));
      if (worst === null || bytes > worst.bytes) worst = { surah: surah.id, ayah: i + 1, words, bytes };
    }
  }
  if (worst === null) throw new Error("no ayah to measure");
  return { surah: worst.surah, ayah: worst.ayah, words: worst.words };
}

export function longestWords(): string[] {
  const words = AYAH_TEXTS_SURAHS.flatMap((surah) => surah.ayahs.flatMap((ayah) => ayah.split(" ")));
  return [...words].sort((a, b) => bytesOf(b) - bytesOf(a)).slice(0, REALISTIC_MARKS);
}

export function measure(): Sizing {
  const w = worstAyah();
  const words = longestWords();
  return {
    fileBytes: RESULTS_FILE_BYTES,
    worst: {
      surah: w.surah,
      ayah: w.ayah,
      words: w.words.length,
      marks: w.words.length * 2,
      verdictBytes: verdictBytes(worstVerdict(w.surah, w.ayah, w.words, BASE_DAY)),
      fit: fitCount((day) => worstVerdict(w.surah, w.ayah, w.words, day)),
    },
    realistic: {
      marks: REALISTIC_MARKS,
      noteChars: REALISTIC_NOTE_CHARS,
      verdictBytes: verdictBytes(realisticVerdict(words, BASE_DAY)),
      fit: fitCount((day) => realisticVerdict(words, day)),
    },
  };
}

function main(): void {
  const s = measure();
  console.log(`FILE SIZE: ${s.fileBytes} bytes, content capacity ${RESULTS_CAPACITY_BYTES} bytes`);
  console.log(`WORST VERDICT: surah ${s.worst.surah} ayah ${s.worst.ayah}, ${s.worst.words} words, ${s.worst.marks} marks, note ${RESULTS_NOTE_MAX_CHARS} chars: ${s.worst.verdictBytes} bytes`);
  console.log(`WORST VERDICTS THAT FIT: ${s.worst.fit}`);
  console.log(`REALISTIC VERDICT: ${s.realistic.marks} marks, note ${s.realistic.noteChars} chars: ${s.realistic.verdictBytes} bytes`);
  console.log(`REALISTIC VERDICTS THAT FIT: ${s.realistic.fit}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
