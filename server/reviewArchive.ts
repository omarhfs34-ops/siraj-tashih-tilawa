import { benchmarkExclusionOf, errorAnnotationsOnExcludedWords, machineExcludedWordIndices } from "./benchmarkEligibility";
import { machineKhafiSignals } from "@shared/khafiSignals";

export type ReviewArchiveRow = {
  submissionUid: string;
  studentName: string;
  surahNumber: number;
  surahName: string;
  ayahNumber: number;
  ayahText: string;
  audioUrl: string | null;
  audioDurationSeconds: number | null;
  status: string;
  aiStatus: string;
  aiSuggestionJson: unknown;
  teacherReviewJson: unknown;
  teacherComment: string | null;
  createdAt: Date | string;
  reviewedAt: Date | string | null;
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

function iso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export function buildReviewedArchive(rows: ReviewArchiveRow[]) {
  const reviewedRows = rows.filter((row) => row.status === "REVIEWED" && row.teacherReviewJson);
  const sessions = reviewedRows.map((row) => {
    const review = parseJson(row.teacherReviewJson) || {};
    const annotations = Array.isArray(review.annotations) ? review.annotations : [];
    const jaliAnnotations = annotations.filter((annotation: any) => annotation?.scope === "JALI");
    const khafiAnnotations = annotations.filter((annotation: any) => annotation?.scope === "KHAFI");

    return {
      submission_uid: row.submissionUid,
      student_name: row.studentName,
      reference: {
        surah_number: row.surahNumber,
        surah_name: row.surahName,
        ayah_number: row.ayahNumber,
        ayah_text: row.ayahText,
      },
      audio: {
        stored: Boolean(row.audioUrl),
        storage_url: row.audioUrl,
        duration_seconds: row.audioDurationSeconds,
      },
      provenance: {
        submitted_at: iso(row.createdAt),
        reviewed_at: iso(row.reviewedAt),
        ai_status_at_review: row.aiStatus,
        ai_evidence: parseJson(row.aiSuggestionJson),
      },
      human_review: {
        sheikh_confidence: review.sheikh_confidence ?? null,
        session_kind: review.session_kind ?? null,
        codebook_version: review.codebook_version ?? null,
        teacher_comment: row.teacherComment,
        annotations,
      },
      jali_annotations: jaliAnnotations,
      khafi_annotations: khafiAnnotations,
      // كلمات لا تحكم عليها الآلة: حكم الشيخ عليها محفوظ، ولا يُحسب للآلة ولا عليها
      machine_excluded_word_indices: machineExcludedWordIndices(parseJson(row.aiSuggestionJson)),
    };
  });

  // الأسباب الستة وترتيبها في server/benchmarkEligibility.ts، المشترك مع البوابة
  const exclusion = (session: (typeof sessions)[number]) => benchmarkExclusionOf(session.human_review, {
    surahNumber: session.reference.surah_number,
    ayahNumber: session.reference.ayah_number,
    ayahText: session.reference.ayah_text,
  }, session.provenance.ai_evidence);
  const countedSessions = sessions.filter((session) => exclusion(session) === null);
  const excludedCount = (label: string) => sessions.filter((session) => exclusion(session) === label).length;
  const uncertainSessionCount = excludedCount("EXCLUDED_UNCERTAIN");
  const devTestSessionCount = excludedCount("EXCLUDED_DEV_TEST");
  const legacySessionCount = excludedCount("EXCLUDED_LEGACY_NO_SESSION_KIND");
  const codebookVersionSessionCount = excludedCount("EXCLUDED_CODEBOOK_VERSION");
  const ayahTextMismatchSessionCount = excludedCount("EXCLUDED_AYAH_TEXT_MISMATCH");
  const alignmentNotCompletedSessionCount = excludedCount("EXCLUDED_ALIGNMENT_NOT_COMPLETED");

  const jali = sessions.map((session) => ({
    ...session,
    khafi_annotations: undefined,
    benchmark_eligibility: exclusion(session) ?? "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
  }));
  const khafi = sessions.map((session) => ({
    ...session,
    jali_annotations: undefined,
    // إشارات الخفي من الآلة بجانب أوسام الشيخ للخفي، لمقارنة لاحقة؛ ولا تدخل قياس الجلي
    machine_khafi_signals: machineKhafiSignals(session.provenance.ai_evidence),
    benchmark_eligibility: false,
    note_ar: "مسار بشري مستقل؛ خارج benchmark الجلي ولا يثبت مصححًا خفيًا آليًا.",
  }));

  const jaliAnnotationCount = countedSessions.reduce((sum, session) => sum + session.jali_annotations.length, 0);
  const khafiAnnotationCount = countedSessions.reduce((sum, session) => sum + session.khafi_annotations.length, 0);
  const jaliErrorCount = countedSessions.reduce(
    (sum, session) => sum + session.jali_annotations.filter((annotation: any) => annotation.error_code !== "jali_00").length,
    0,
  );
  const machineExcludedWordErrorCount = countedSessions.reduce(
    (sum, session) => sum + errorAnnotationsOnExcludedWords(session.jali_annotations, session.provenance.ai_evidence).length,
    0,
  );

  return {
    schema_version: "siraj-reviewed-human-archive-v1",
    generated_at: new Date().toISOString(),
    source: "reviewed_human_sessions_only",
    eligibility: countedSessions.length > 0
      ? "CANDIDATE_ARCHIVE_PENDING_REAL_SESSION_GATE"
      : "BLOCKED_NO_REVIEWED_SESSIONS",
    stats: {
      // كل المراجعات المحفوظة، مؤهلة وغير مؤهلة؛ وصفيّ لا يدخل القياس
      saved_review_count: sessions.length,
      reviewed_session_count: countedSessions.length,
      uncertain_session_count: uncertainSessionCount,
      dev_test_session_count: devTestSessionCount,
      legacy_no_session_kind_count: legacySessionCount,
      codebook_version_session_count: codebookVersionSessionCount,
      ayah_text_mismatch_session_count: ayahTextMismatchSessionCount,
      alignment_not_completed_session_count: alignmentNotCompletedSessionCount,
      jali_annotation_count: jaliAnnotationCount,
      jali_error_annotation_count: jaliErrorCount,
      // من الأخطاء السابقة: ما وقع على كلمة لا تحكم عليها الآلة
      machine_excluded_word_error_count: machineExcludedWordErrorCount,
      khafi_annotation_count: khafiAnnotationCount,
      real_session_acceptance_gate: "NOT_EVALUATED_HERE",
    },
    jali,
    khafi,
  };
}
