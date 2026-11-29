export const SHEIKH_CONFIDENCE_VALUES = ["certain", "probable", "uncertain"] as const;
export type SheikhConfidence = (typeof SHEIKH_CONFIDENCE_VALUES)[number];

export const SHEIKH_CONFIDENCE_LABELS_AR: Record<SheikhConfidence, string> = {
  certain: "مؤكد",
  probable: "راجح",
  uncertain: "متردد",
};

export const SESSION_KIND_VALUES = ["real", "dev_test"] as const;
export type SessionKind = (typeof SESSION_KIND_VALUES)[number];

export const SESSION_KIND_LABELS_AR: Record<SessionKind, string> = {
  real: "جلسة حقيقية",
  dev_test: "اختبار متعمَّد",
};

export type SessionExclusion = "EXCLUDED_LEGACY_NO_SESSION_KIND" | "EXCLUDED_DEV_TEST" | "EXCLUDED_UNCERTAIN";

// Order matters: a review saved before session_kind existed is legacy first,
// then a deliberate test, then an uncertain judgment. One label per session.
export function exclusionOf(review: { session_kind?: unknown; sheikh_confidence?: unknown } | null | undefined): SessionExclusion | null {
  if (!SESSION_KIND_VALUES.includes(review?.session_kind as SessionKind)) return "EXCLUDED_LEGACY_NO_SESSION_KIND";
  if (review?.session_kind === "dev_test") return "EXCLUDED_DEV_TEST";
  if (review?.sheikh_confidence === "uncertain") return "EXCLUDED_UNCERTAIN";
  return null;
}

export type ReviewAnnotationLike = {
  scope?: unknown;
  error_code?: unknown;
  annotation_unit?: unknown;
  word_index?: unknown;
};

export function hasCleanSessionAnnotation(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((item: ReviewAnnotationLike) => (
    item?.scope === "JALI"
    && item?.error_code === "jali_00"
    && item?.annotation_unit === "SESSION"
    && item?.word_index === -1
  ));
}

export function requiresCleanSessionConfirmation(value: unknown, confirmed: boolean): boolean {
  return hasCleanSessionAnnotation(value) && !confirmed;
}

export function hasJaliJudgment(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  return value.some((item: ReviewAnnotationLike) => item?.scope === "JALI");
}

export type WordTextAnnotation = { word_index: number; word_text?: string; annotation_unit?: unknown };

// نص الكلمة يُؤخذ من نص الآية المحفوظ في التسليم، مقسومًا بالمسافة كما في صفحة الشيخ (الترقيم من صفر).
// ما يرسله المتصفح يُتجاهل، ووسوم الجلسة تبقى كما هي، ورقم كلمة خارج الآية يرفض المراجعة كلها.
export function withSourceWordTexts<T extends WordTextAnnotation>(annotations: readonly T[], ayahText: string): T[] {
  return annotations.map((annotation) => {
    if (annotation.annotation_unit === "SESSION") return annotation;
    const words = ayahText.split(" ");
    const index = annotation.word_index;
    if (!Number.isInteger(index) || index < 0 || index >= words.length) {
      throw new Error(`Review rejected: word_index ${index} is outside the ayah, which has ${words.length} words numbered from 0`);
    }
    return { ...annotation, word_text: words[index] };
  });
}
