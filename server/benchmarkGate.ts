import { benchmarkExclusionOf, errorAnnotationsOnExcludedWords } from "./benchmarkEligibility";

type JsonLike = unknown;

export type BenchmarkRow = {
  submissionUid: string;
  status: string;
  aiStatus: string;
  surahNumber: number;
  ayahNumber: number;
  ayahText: string;
  aiSuggestionJson: JsonLike;
  teacherReviewJson: JsonLike;
};

function parseJson(value: JsonLike): any | null {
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

function annotationsOf(row: BenchmarkRow): any[] {
  const review = parseJson(row.teacherReviewJson);
  return Array.isArray(review?.annotations) ? review.annotations : [];
}

function jaliAnnotationsOf(row: BenchmarkRow): any[] {
  return annotationsOf(row).filter((annotation) => annotation?.scope === "JALI");
}

function isCleanJaliSession(row: BenchmarkRow): boolean {
  const jali = jaliAnnotationsOf(row);
  return jali.length === 1
    && jali[0]?.error_code === "jali_00"
    && jali[0]?.annotation_unit === "SESSION"
    && jali[0]?.word_index === -1;
}

function hasReference(row: BenchmarkRow): boolean {
  return Number.isInteger(row.surahNumber)
    && Number.isInteger(row.ayahNumber)
    && typeof row.ayahText === "string"
    && row.ayahText.trim().length > 0;
}

function hasAiEvidence(row: BenchmarkRow): boolean {
  const ai = parseJson(row.aiSuggestionJson);
  return Boolean(ai?.candidate_proposal?.reference_verse && ai?.candidate_proposal?.student_output);
}

function provenanceOf(row: BenchmarkRow) {
  const review = parseJson(row.teacherReviewJson);
  return {
    teacherAlias: typeof review?.teacher_alias === "string" ? review.teacher_alias.trim() : "",
    deviceId: typeof review?.device_id === "string" ? review.device_id.trim() : "",
  };
}

// الأسباب الستة وترتيبها في server/benchmarkEligibility.ts، المشترك مع الأرشيف
function exclusionOfRow(row: BenchmarkRow) {
  return benchmarkExclusionOf(parseJson(row.teacherReviewJson), row, parseJson(row.aiSuggestionJson));
}

export function buildBenchmarkReadiness(rows: BenchmarkRow[]) {
  const humanReviewed = rows.filter((row) => row.status === "REVIEWED" && parseJson(row.teacherReviewJson));
  const excludedAs = (label: string) => humanReviewed.filter((row) => exclusionOfRow(row) === label);
  const uncertain = excludedAs("EXCLUDED_UNCERTAIN");
  const devTest = excludedAs("EXCLUDED_DEV_TEST");
  const legacy = excludedAs("EXCLUDED_LEGACY_NO_SESSION_KIND");
  const codebookVersion = excludedAs("EXCLUDED_CODEBOOK_VERSION");
  const ayahTextMismatch = excludedAs("EXCLUDED_AYAH_TEXT_MISMATCH");
  const alignmentNotCompleted = excludedAs("EXCLUDED_ALIGNMENT_NOT_COMPLETED");
  const reviewed = humanReviewed.filter((row) => exclusionOfRow(row) === null);
  const reviewedWithJali = reviewed.filter((row) => jaliAnnotationsOf(row).length > 0);
  const excludedWordErrors = (row: BenchmarkRow) => errorAnnotationsOnExcludedWords(annotationsOf(row), parseJson(row.aiSuggestionJson));
  // خطأ على كلمة لا تحكم عليها الآلة لا يجعل الجلسة إيجابية في قياس الآلة
  const positiveJali = reviewedWithJali.filter((row) => {
    const excluded = excludedWordErrors(row);
    return jaliAnnotationsOf(row).some((annotation) => annotation?.error_code !== "jali_00" && !excluded.includes(annotation));
  });
  const machineExcludedWordErrorCount = reviewed.reduce((sum, row) => sum + excludedWordErrors(row).length, 0);
  const cleanJali = reviewedWithJali.filter(isCleanJaliSession);
  const withAiEvidence = reviewed.filter(hasAiEvidence);
  const withReference = reviewed.filter(hasReference);
  const teacherAliases = new Set(reviewed.map((row) => provenanceOf(row).teacherAlias).filter(Boolean));
  const deviceIds = new Set(reviewed.map((row) => provenanceOf(row).deviceId).filter(Boolean));
  const codebookComplete = reviewed.filter((row) => {
    const review = parseJson(row.teacherReviewJson);
    return typeof review?.codebook_version === "string" && review.codebook_version.length > 0;
  });

  const checks = {
    min_reviewed_sessions_3: { passed: reviewed.length >= 3, actual: reviewed.length, required: 3 },
    jali_positive_sessions: { passed: positiveJali.length >= 1, actual: positiveJali.length, required: 1 },
    jali_clean_sessions: { passed: cleanJali.length >= 1, actual: cleanJali.length, required: 1 },
    ai_evidence_sessions: { passed: withAiEvidence.length >= 1, actual: withAiEvidence.length, required: 1 },
    reference_integrity_fields: { passed: withReference.length === reviewed.length && reviewed.length > 0, actual: withReference.length, required: reviewed.length || 1 },
    codebook_version: { passed: codebookComplete.length === reviewed.length && reviewed.length > 0, actual: codebookComplete.length, required: reviewed.length || 1 },
    teacher_diversity: { passed: teacherAliases.size >= 2, actual: teacherAliases.size, required: 2 },
    device_diversity: { passed: deviceIds.size >= 2, actual: deviceIds.size, required: 2 },
  };

  let readinessStatus: string;
  if (reviewed.length === 0) {
    readinessStatus = "BLOCKED_NO_REVIEWED_SESSIONS";
  } else if (reviewedWithJali.length === 0) {
    readinessStatus = "BLOCKED_NO_JALI_LABELS";
  } else if (!checks.teacher_diversity.passed || !checks.device_diversity.passed) {
    readinessStatus = "BLOCKED_MISSING_PROVENANCE";
  } else if (Object.values(checks).some((check) => !check.passed)) {
    readinessStatus = "BLOCKED_INSUFFICIENT_BENCHMARK_DATA";
  } else {
    readinessStatus = "READY_FOR_PRE_REGISTERED_METRICS_ONLY";
  }

  return {
    schema_version: "siraj-jali-benchmark-gate-v1",
    generated_at: new Date().toISOString(),
    readiness_status: readinessStatus,
    metric_status: readinessStatus === "READY_FOR_PRE_REGISTERED_METRICS_ONLY" ? "METRICS_MAY_BE_RUN_AFTER_FREEZE" : "NOT_COMPUTABLE",
    scope: "JALI_ONLY",
    khafi_policy: "EXCLUDED_FROM_JALI_BENCHMARK",
    reviewed_session_count: reviewed.length,
    uncertain_session_count: uncertain.length,
    dev_test_session_count: devTest.length,
    legacy_no_session_kind_count: legacy.length,
    codebook_version_session_count: codebookVersion.length,
    ayah_text_mismatch_session_count: ayahTextMismatch.length,
    alignment_not_completed_session_count: alignmentNotCompleted.length,
    machine_excluded_word_error_count: machineExcludedWordErrorCount,
    jali_labeled_session_count: reviewedWithJali.length,
    positive_jali_session_count: positiveJali.length,
    clean_jali_session_count: cleanJali.length,
    ai_evidence_session_count: withAiEvidence.length,
    teacher_alias_count: teacherAliases.size,
    device_id_count: deviceIds.size,
    checks,
    next_required_action_ar: readinessStatus === "READY_FOR_PRE_REGISTERED_METRICS_ONLY"
      ? "تثبيت manifest ومعاملات القياس مسبقًا ثم تشغيل المقاييس المسجلة فقط."
      : "جمع جلسات JALI حقيقية مع وسم سليم/خطأ، وتسجيل provenance للشيخ والجهاز، ثم إعادة الفحص.",
  };
}
