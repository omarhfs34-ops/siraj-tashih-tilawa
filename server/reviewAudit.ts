import { errorAnnotationsOnExcludedWords, machineExcludedWordIndices } from "./benchmarkEligibility";

export type ReviewAuditInput = {
  submissionUid: string;
  aiStatus: string;
  aiSuggestionJson: unknown;
  teacherReviewJson: unknown;
};

function parseJson(value: unknown): any | null {
  if (!value) return null;
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}

function asWordIndices(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is number => Number.isInteger(item) && item >= 0)
    .sort((a, b) => a - b)
    .filter((item, index, items) => index === 0 || item !== items[index - 1]);
}

export function buildReviewAudit(input: ReviewAuditInput) {
  const review = parseJson(input.teacherReviewJson);
  if (!input.teacherReviewJson || !review) {
    return {
      submission_uid: input.submissionUid,
      comparison_status: "PENDING_HUMAN_REVIEW",
      metric_status: "NOT_COMPUTABLE",
      reason_ar: "لم يعتمد الشيخ هذه الجلسة بعد؛ حُجبت مخرجات AI لحماية استقلال الحكم البشري.",
      ai_status: "HIDDEN_UNTIL_HUMAN_REVIEW",
      ai_operation_count: 0,
      human_jali_annotation_count: 0,
      human_jali_error_count: 0,
      ai_word_indices: [],
      human_word_indices: [],
      descriptive_word_overlap: [],
      ai_only_word_indices: [],
      human_only_word_indices: [],
    };
  }

  const ai = parseJson(input.aiSuggestionJson);
  const annotations = Array.isArray(review?.annotations) ? review.annotations : [];
  const jaliAnnotations = annotations.filter((annotation: any) => annotation?.scope === "JALI");
  const humanErrorAnnotations = jaliAnnotations.filter((annotation: any) => annotation?.error_code !== "jali_00");
  const aiOperations = Array.isArray(ai?.candidate_proposal?.v42_alignment?.operations)
    ? ai.candidate_proposal.v42_alignment.operations
    : [];
  const aiWordIndices = asWordIndices(
    aiOperations.flatMap((operation: any) => Array.isArray(operation?.affected_word_indices) ? operation.affected_word_indices : []),
  );
  const humanWordIndices = asWordIndices(humanErrorAnnotations.map((annotation: any) => annotation?.word_index));
  const overlap = aiWordIndices.filter((wordIndex) => humanWordIndices.includes(wordIndex));
  const aiOnly = aiWordIndices.filter((wordIndex) => !humanWordIndices.includes(wordIndex));
  const humanOnly = humanWordIndices.filter((wordIndex) => !aiWordIndices.includes(wordIndex));

  if (jaliAnnotations.length === 0) {
    return {
      submission_uid: input.submissionUid,
      comparison_status: "BLOCKED_NO_JALI_HUMAN_LABELS",
      metric_status: "NOT_COMPUTABLE",
      reason_ar: "الجلسة مراجعة بشريًا، لكنها لا تحتوي وسم JALI؛ ووسم KHAFI وحده لا يصلح benchmark للجلي.",
      ai_status: input.aiStatus,
      ai_operation_count: aiOperations.length,
      human_jali_annotation_count: 0,
      human_jali_error_count: 0,
      ai_word_indices: aiWordIndices,
      human_word_indices: [],
      descriptive_word_overlap: [],
      ai_only_word_indices: aiWordIndices,
      human_only_word_indices: [],
    };
  }

  // الآلة غير متاحة للمقارنة: محاذاة لم تكتمل، أو لا ناتج آلي أصلًا؛ فلا تُعدّ أخطاء الشيخ أخطاءً فاتت الآلة
  const alignment = ai?.candidate_proposal?.v42_alignment;
  const alignmentStatus = typeof alignment?.status === "string" ? alignment.status : "MISSING";
  if (alignmentStatus !== "COMPLETED") {
    return {
      submission_uid: input.submissionUid,
      comparison_status: "BLOCKED_AI_ALIGNMENT_NOT_COMPLETED",
      metric_status: "NOT_COMPUTABLE",
      reason_ar: "لم تكتمل المحاذاة الآلية لهذه الجلسة، فالآلة غير متاحة للمقارنة، ولا تُعدّ أخطاء الشيخ أخطاءً فاتت الآلة.",
      ai_status: input.aiStatus,
      ai_alignment_status: alignmentStatus,
      ai_alignment_error_code: typeof alignment?.error_code === "string" ? alignment.error_code : null,
      ai_operation_count: null,
      human_jali_annotation_count: jaliAnnotations.length,
      human_jali_error_count: humanErrorAnnotations.length,
      ai_word_indices: [],
      human_word_indices: humanWordIndices,
      descriptive_word_overlap: [],
      ai_only_word_indices: [],
      human_only_word_indices: [],
    };
  }

  // كلمة لا تحكم عليها الآلة تخرج من المقارنة في الجهتين، ويبقى عدد أخطاء الشيخ عليها
  const excluded = machineExcludedWordIndices(ai);
  const judged = (wordIndex: number) => !excluded.includes(wordIndex);
  return {
    submission_uid: input.submissionUid,
    comparison_status: "DESCRIPTIVE_WORD_OVERLAP_ONLY",
    metric_status: "NOT_A_BENCHMARK_METRIC",
    reason_ar: "هذه مطابقة وصفية لمواضع الكلمات فقط؛ لا تُسمى دقة أو استرجاعًا قبل اكتمال مجموعة سلبية وإيجابية وتعريف ربط نوع الخطأ.",
    ai_status: input.aiStatus,
    ai_operation_count: aiOperations.length,
    human_jali_annotation_count: jaliAnnotations.length,
    human_jali_error_count: humanErrorAnnotations.length,
    ai_word_indices: aiWordIndices.filter(judged),
    human_word_indices: humanWordIndices.filter(judged),
    descriptive_word_overlap: overlap.filter(judged),
    ai_only_word_indices: aiOnly.filter(judged),
    human_only_word_indices: humanOnly.filter(judged),
    machine_excluded_word_indices: excluded,
    human_jali_error_on_excluded_word_count: errorAnnotationsOnExcludedWords(annotations, ai).length,
  };
}
