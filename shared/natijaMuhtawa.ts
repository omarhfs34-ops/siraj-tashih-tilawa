// محتوى ملف النتائج (المرحلة 6): أحكام الشيخ على تسليمات طالب، من حقول مسموحة وحدها.
// لا يدخله ناتج النموذج ولا المقارنة، ولا الكنية ولا معرّف الطالب، ولا اسم الشيخ ولا جهازه، ولا درجة يقينه.
// والتسليم الذي وسمه الشيخ تجربة لا يدخل (قرار عمر، 2026-11-18).
// يعمل في node وفي المتصفح، ولا يستورد شيئًا. والتشفير والحشو في shared/natija.ts.

export const RESULTS_CONTENT_VERSION = 1;
// أطول ملاحظة تدخل الملف، بالحروف. وما زاد يُقطع وتوضع علامة القطع (قرار عمر، 2026-11-18)
export const RESULTS_NOTE_MAX_CHARS = 2000;

export type ResultMark = {
  scope: "JALI" | "KHAFI";
  code: string;
  label: string;
  degree: string | null;
  // رقم الكلمة من صفر، وnull لوسم الجلسة
  word: number | null;
  wordText: string | null;
};

export type ResultItem = {
  surah: number;
  ayah: number;
  // تاريخ الحكم بالتوقيت العالمي، YYYY-MM-DD
  reviewedAt: string;
  note: string | null;
  noteCut: boolean;
  marks: ResultMark[];
};

export type ResultsContent = {
  v: number;
  // وقت بناء الملف، YYYY-MM-DDTHH:MM:SSZ
  builtAt: string;
  // أحكام لم يسعها الملف، وهي الأقدم
  dropped: number;
  items: ResultItem[];
};

// الأعمدة التي تُقرأ من القاعدة، ولا غيرها
export type ReviewedRow = {
  surahNumber: number;
  ayahNumber: number;
  teacherReviewJson: unknown;
  teacherComment: string | null;
  reviewedAt: Date | null;
};

const encoder = new TextEncoder();

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function utcSecond(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function cutNote(comment: string | null): { note: string | null; noteCut: boolean } {
  if (typeof comment !== "string" || comment.trim() === "") return { note: null, noteCut: false };
  const chars = Array.from(comment);
  if (chars.length <= RESULTS_NOTE_MAX_CHARS) return { note: comment, noteCut: false };
  return { note: chars.slice(0, RESULTS_NOTE_MAX_CHARS).join(""), noteCut: true };
}

// الوسم من حقول بعينها. وما لم يكن على الشكل المتوقع يُترك
function toMark(annotation: unknown): ResultMark | null {
  if (!isObject(annotation)) return null;
  const { scope, error_code, error_label_ar, jali_degree, word_index, word_text, annotation_unit } = annotation;
  if (scope !== "JALI" && scope !== "KHAFI") return null;
  if (typeof error_code !== "string" || typeof error_label_ar !== "string") return null;
  const session = annotation_unit === "SESSION";
  const word = !session && typeof word_index === "number" && Number.isInteger(word_index) && word_index >= 0 ? word_index : null;
  return {
    scope,
    code: error_code,
    label: error_label_ar,
    degree: typeof jali_degree === "string" ? jali_degree : null,
    word,
    wordText: word !== null && typeof word_text === "string" ? word_text : null,
  };
}

// حكم واحد. null: لا يدخل الملف (لم يُحكم عليه، أو وسمه الشيخ تجربة)
export function toResultItem(row: ReviewedRow): ResultItem | null {
  if (!(row.reviewedAt instanceof Date) || Number.isNaN(row.reviewedAt.getTime())) return null;
  const review = isObject(row.teacherReviewJson) ? row.teacherReviewJson : {};
  if (review.session_kind === "dev_test") return null;
  const annotations = Array.isArray(review.annotations) ? review.annotations : [];
  const marks: ResultMark[] = [];
  for (const annotation of annotations) {
    const mark = toMark(annotation);
    if (mark !== null) marks.push(mark);
  }
  return {
    surah: row.surahNumber,
    ayah: row.ayahNumber,
    reviewedAt: utcDate(row.reviewedAt),
    ...cutNote(row.teacherComment),
    marks,
  };
}

export function contentBytes(content: ResultsContent): number {
  return encoder.encode(JSON.stringify(content)).length;
}

// الأحدث أولًا، ويُضاف ما يسعه الحد. فإذا لم يسع حكمٌ وقف، وعُدّ هو وما بعده متروكًا
export function buildResultsContent(rows: readonly ReviewedRow[], builtAt: Date, capacityBytes: number): ResultsContent {
  const items: ResultItem[] = [];
  for (const row of rows) {
    const item = toResultItem(row);
    if (item !== null) items.push(item);
  }
  items.sort((a, b) => (a.reviewedAt < b.reviewedAt ? 1 : a.reviewedAt > b.reviewedAt ? -1 : 0));
  const content: ResultsContent = { v: RESULTS_CONTENT_VERSION, builtAt: utcSecond(builtAt), dropped: 0, items: [] };
  for (let i = 0; i < items.length; i++) {
    content.items.push(items[i]);
    content.dropped = items.length - i - 1;
    if (contentBytes(content) > capacityBytes) {
      content.items.pop();
      content.dropped = items.length - i;
      break;
    }
  }
  if (contentBytes(content) > capacityBytes) throw new Error("even an empty results file does not fit");
  return content;
}

function isMark(value: unknown): value is ResultMark {
  if (!isObject(value)) return false;
  const nullableString = (v: unknown) => v === null || typeof v === "string";
  return (
    (value.scope === "JALI" || value.scope === "KHAFI")
    && typeof value.code === "string"
    && typeof value.label === "string"
    && nullableString(value.degree)
    && (value.word === null || (typeof value.word === "number" && Number.isInteger(value.word) && value.word >= 0))
    && nullableString(value.wordText)
  );
}

function isItem(value: unknown): value is ResultItem {
  if (!isObject(value)) return false;
  return (
    typeof value.surah === "number" && Number.isInteger(value.surah)
    && typeof value.ayah === "number" && Number.isInteger(value.ayah)
    && typeof value.reviewedAt === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value.reviewedAt)
    && (value.note === null || typeof value.note === "string")
    && typeof value.noteCut === "boolean"
    && Array.isArray(value.marks) && value.marks.every(isMark)
  );
}

// يفحص شكل المحتوى بعد الفك، فلا تعرض الصفحة ما لا تعرف شكله
export function parseResultsContent(text: string): ResultsContent {
  const data: unknown = JSON.parse(text);
  if (
    !isObject(data)
    || data.v !== RESULTS_CONTENT_VERSION
    || typeof data.builtAt !== "string"
    || typeof data.dropped !== "number" || !Number.isInteger(data.dropped) || data.dropped < 0
    || !Array.isArray(data.items) || !data.items.every(isItem)
  ) {
    throw new Error("the results content does not have the expected shape");
  }
  return { v: data.v, builtAt: data.builtAt, dropped: data.dropped, items: data.items };
}
