// الكلمة التي وُضعت فيها صيغة الفهرس في المرجع، فلا تحكم عليها الآلة، لتعرضها صفحة الشيخ كما تعرض مواضع الأخطاء.
// الفهرس والنموذج على صيغة نطق قديمة في هذه الكلمة: لو قرأها الطالب بتلك الصيغة لم تنبّه الآلة، والحكم للشيخ
export const INDEX_OVERRIDE_NOTICE_AR = "لا تحكم الآلة على هذه الكلمة في هذه الآية، فاستمع إليها";

export type IndexOverrideNotice = { wordIndex: number; kind: string; words: string[] };

type IndexOverrideLike = { status?: unknown; index_override?: { applied?: unknown; word_index?: unknown; kind?: unknown; affected_words?: unknown } } | null | undefined;

export function indexOverrideNotice(alignment: unknown): IndexOverrideNotice | null {
  const a = alignment as IndexOverrideLike;
  const override = a?.index_override;
  if (a?.status !== "COMPLETED" || override?.applied !== true) return null;
  const wordIndex = override.word_index;
  if (typeof wordIndex !== "number" || !Number.isInteger(wordIndex) || wordIndex < 0) return null;
  return {
    wordIndex,
    kind: String(override.kind),
    words: Array.isArray(override.affected_words) ? override.affected_words.map(String) : [],
  };
}
