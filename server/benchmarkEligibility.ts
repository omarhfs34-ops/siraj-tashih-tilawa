import { exclusionOf, type SessionExclusion } from "@shared/reviewValidation";
import { JALI_CODEBOOK_VERSION } from "@shared/jaliCodebook";
import { getAyahText } from "@shared/ayahTexts";

export type BenchmarkExclusion =
  | SessionExclusion
  | "EXCLUDED_CODEBOOK_VERSION"
  | "EXCLUDED_AYAH_TEXT_MISMATCH"
  | "EXCLUDED_ALIGNMENT_NOT_COMPLETED";

export type BenchmarkReference = { surahNumber: number; ayahNumber: number; ayahText: string };

type AiSuggestionLike = { candidate_proposal?: { v42_alignment?: { status?: unknown } } } | null | undefined;

// ناتج فيه اقتراح آلي ولم تكتمل محاذاته، أو ليس فيه حالة محاذاة أصلًا. وما لا اقتراح فيه لا يدخل هنا
function alignmentNotCompleted(aiSuggestion: unknown): boolean {
  const proposal = (aiSuggestion as AiSuggestionLike)?.candidate_proposal;
  if (!proposal) return false;
  return proposal.v42_alignment?.status !== "COMPLETED";
}

type IndexOverrideLike = {
  candidate_proposal?: { v42_alignment?: { status?: unknown; index_override?: { applied?: unknown; word_index?: unknown } } };
} | null | undefined;

// كلمة وُضعت فيها صيغة الفهرس في المرجع، فلا تحكم عليها الآلة: حكم الشيخ عليها لا يُحسب للآلة ولا عليها.
// الرقم من ناتج الآلة المحفوظ، ولا يُعاد حسابه. وللأرشيف والبوابة والتدقيق
export function machineExcludedWordIndices(aiSuggestion: unknown): number[] {
  const alignment = (aiSuggestion as IndexOverrideLike)?.candidate_proposal?.v42_alignment;
  const override = alignment?.index_override;
  if (alignment?.status !== "COMPLETED" || override?.applied !== true) return [];
  const wordIndex = override.word_index;
  return typeof wordIndex === "number" && Number.isInteger(wordIndex) && wordIndex >= 0 ? [wordIndex] : [];
}

// أوسام الشيخ الجلية التي هي خطأ، على كلمة لا تحكم عليها الآلة
export function errorAnnotationsOnExcludedWords(annotations: unknown, aiSuggestion: unknown): unknown[] {
  const excluded = machineExcludedWordIndices(aiSuggestion);
  if (!Array.isArray(annotations) || excluded.length === 0) return [];
  return annotations.filter((annotation: any) =>
    annotation?.scope === "JALI" && annotation?.error_code !== "jali_00" && excluded.includes(annotation?.word_index));
}

// حكم الأهلية الواحد للأرشيف والبوابة. سبب واحد لكل جلسة، بهذا الترتيب:
// أسباب exclusionOf الثلاث، ثم نسخة دليل غير الحالية، ثم نص آية يخالف shared/ayahTexts.json،
// ثم محاذاة آلية لم تكتمل
export function benchmarkExclusionOf(
  review: { session_kind?: unknown; sheikh_confidence?: unknown; codebook_version?: unknown } | null | undefined,
  reference: BenchmarkReference,
  aiSuggestion: unknown,
): BenchmarkExclusion | null {
  const exclusion = exclusionOf(review);
  if (exclusion) return exclusion;
  if (review?.codebook_version !== JALI_CODEBOOK_VERSION) return "EXCLUDED_CODEBOOK_VERSION";
  if (reference.ayahText !== getAyahText(reference.surahNumber, reference.ayahNumber)) return "EXCLUDED_AYAH_TEXT_MISMATCH";
  if (alignmentNotCompleted(aiSuggestion)) return "EXCLUDED_ALIGNMENT_NOT_COMPLETED";
  return null;
}
