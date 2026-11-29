// مواضع الوقف التي نقلها مرشّح الوقف خارج النطاق، لتعرضها صفحة الشيخ كما تعرض مواضع الأخطاء.
// المرشّح بلا أزمنة: لا يفرّق بين وقف عند العلامة ووصلٍ حُذفت فيه حركة آخر الكلمة، فالشيخ يسمع الموضع
export type WaqfNotice = { wordIndex: number; mark: string; words: string[] };

type WaqfFilterLike = { waqf_filter?: { marks?: unknown } } | null | undefined;

export function waqfNotices(alignment: unknown): WaqfNotice[] {
  const marks = (alignment as WaqfFilterLike)?.waqf_filter?.marks;
  if (!Array.isArray(marks)) return [];
  return marks
    .filter((m) => m?.outcome === "MOVED" && Number.isInteger(m.word_index))
    .map((m) => ({
      wordIndex: m.word_index,
      mark: String(m.mark),
      words: Array.isArray(m.affected_words) ? m.affected_words.map(String) : [],
    }));
}
