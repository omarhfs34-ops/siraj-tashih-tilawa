import { describe, expect, it } from "vitest";
import { buildReviewedArchive } from "./reviewArchive";
import { buildBenchmarkReadiness } from "./benchmarkGate";
import { JALI_CODEBOOK_VERSION } from "@shared/jaliCodebook";
import { getAyahText } from "@shared/ayahTexts";

const AYAH_1_5 = getAyahText(1, 5);
if (AYAH_1_5 === null) throw new Error("shared/ayahTexts.json has no text for 1:5");
const AYAH_1_5_WORDS = AYAH_1_5.split(" ");

const baseRow = {
  submissionUid: "sub_test",
  studentName: "طالب اختبار",
  surahNumber: 1,
  surahName: "الفاتحة",
  ayahNumber: 5,
  ayahText: AYAH_1_5,
  audioUrl: "/manus-storage/test.webm",
  audioDurationSeconds: 5,
  aiStatus: "PROPOSED_PENDING_EXPERT_REVIEW",
  aiSuggestionJson: { candidate_proposal: { approval_state: "PENDING_EXPERT_REVIEW", v42_alignment: { status: "COMPLETED" } } },
  teacherComment: "أحسنت، راجع الشدة.",
  createdAt: new Date("2026-09-21T00:00:00Z"),
  reviewedAt: new Date("2026-09-21T01:00:00Z"),
};

describe("buildReviewedArchive", () => {
  it("blocks the archive when all sessions are unreviewed", () => {
    const archive = buildReviewedArchive([
      { ...baseRow, status: "READY_FOR_TEACHER", teacherReviewJson: null },
    ]);

    expect(archive.eligibility).toBe("BLOCKED_NO_REVIEWED_SESSIONS");
    expect(archive.stats.reviewed_session_count).toBe(0);
    expect(archive.jali).toHaveLength(0);
    expect(archive.khafi).toHaveLength(0);
  });

  it("exports only reviewed annotations and keeps KHAFI out of the JALI benchmark", () => {
    const archive = buildReviewedArchive([
      {
        ...baseRow,
        status: "REVIEWED",
        teacherReviewJson: {
          sheikh_confidence: "certain",
          session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION,
          annotations: [
            { word_index: 0, word_text: AYAH_1_5_WORDS[0], error_code: "jali_05", error_label_ar: "عدم الإتيان بالشدة", scope: "JALI" },
            { word_index: 1, word_text: AYAH_1_5_WORDS[1], error_code: "khafi_ghonna", error_label_ar: "قصر الغنة", scope: "KHAFI" },
          ],
        },
      },
    ]);

    expect(archive.eligibility).toBe("CANDIDATE_ARCHIVE_PENDING_REAL_SESSION_GATE");
    expect(archive.stats.reviewed_session_count).toBe(1);
    expect(archive.stats.jali_error_annotation_count).toBe(1);
    expect(archive.stats.khafi_annotation_count).toBe(1);
    expect(archive.jali[0]?.benchmark_eligibility).toBe("CANDIDATE_ONLY_PENDING_BENCHMARK_GATE");
    expect(archive.jali[0]?.khafi_annotations).toBeUndefined();
    expect(archive.khafi[0]?.benchmark_eligibility).toBe(false);
    expect(archive.khafi[0]?.jali_annotations).toBeUndefined();
  });

  it("keeps uncertain sessions in the archive with their confidence", () => {
    const archive = buildReviewedArchive([
      {
        ...baseRow,
        status: "REVIEWED",
        teacherReviewJson: {
          sheikh_confidence: "uncertain",
          session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION,
          annotations: [
            { word_index: 0, word_text: AYAH_1_5_WORDS[0], error_code: "jali_05", error_label_ar: "عدم الإتيان بالشدة", scope: "JALI" },
          ],
        },
      },
    ]);

    expect(archive.stats.reviewed_session_count).toBe(0);
    expect(archive.stats.uncertain_session_count).toBe(1);
    expect(archive.eligibility).toBe("BLOCKED_NO_REVIEWED_SESSIONS");
    expect(archive.jali).toHaveLength(1);
    expect(archive.jali[0]?.human_review.sheikh_confidence).toBe("uncertain");
    expect(archive.jali[0]?.benchmark_eligibility).toBe("EXCLUDED_UNCERTAIN");
  });

  it("marks uncertain sessions EXCLUDED_UNCERTAIN in the JALI archive and leaves others as candidates", () => {
    const review = (confidence: string) => ({
      sheikh_confidence: confidence,
      session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION,
      annotations: [
        { word_index: 0, word_text: AYAH_1_5_WORDS[0], error_code: "jali_05", error_label_ar: "عدم الإتيان بالشدة", scope: "JALI" },
      ],
    });
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_uncertain", status: "REVIEWED", teacherReviewJson: review("uncertain") },
      { ...baseRow, submissionUid: "sub_probable", status: "REVIEWED", teacherReviewJson: review("probable") },
    ]);

    expect(archive.jali[0]?.benchmark_eligibility).toBe("EXCLUDED_UNCERTAIN");
    expect(archive.jali[1]?.benchmark_eligibility).toBe("CANDIDATE_ONLY_PENDING_BENCHMARK_GATE");
  });

  it("counts only non-uncertain sessions in stats and keeps uncertain ones in the exported arrays", () => {
    const review = (confidence: string) => ({
      sheikh_confidence: confidence,
      session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION,
      annotations: [
        { word_index: 0, error_code: "jali_05", scope: "JALI" },
        { word_index: 1, error_code: "khafi_ghonna", scope: "KHAFI" },
      ],
    });
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_certain", status: "REVIEWED", teacherReviewJson: review("certain") },
      { ...baseRow, submissionUid: "sub_uncertain", status: "REVIEWED", teacherReviewJson: review("uncertain") },
    ]);

    expect(archive.eligibility).toBe("CANDIDATE_ARCHIVE_PENDING_REAL_SESSION_GATE");
    expect(archive.stats.reviewed_session_count).toBe(1);
    expect(archive.stats.uncertain_session_count).toBe(1);
    expect(archive.stats.jali_annotation_count).toBe(1);
    expect(archive.stats.jali_error_annotation_count).toBe(1);
    expect(archive.stats.khafi_annotation_count).toBe(1);
    expect(archive.jali).toHaveLength(2);
    expect(archive.khafi).toHaveLength(2);
    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
      "EXCLUDED_UNCERTAIN",
    ]);
  });

  it("keeps legacy jali_01 and jali_02 reviews in the archive, counted as codebook exclusions and not as eligible", () => {
    const archive = buildReviewedArchive([
      {
        ...baseRow,
        status: "REVIEWED",
        teacherReviewJson: {
          sheikh_confidence: "certain",
          session_kind: "real", codebook_version: "v2.0",
          annotations: [
            { word_index: 0, error_code: "jali_01", error_label_ar: "الخطأ", scope: "JALI" },
            { word_index: 1, error_code: "jali_02", error_label_ar: "التنبيه", scope: "JALI" },
          ],
        },
      },
    ]);

    expect(archive.jali).toHaveLength(1);
    expect(archive.jali[0]?.jali_annotations.map((annotation) => annotation.error_code)).toEqual(["jali_01", "jali_02"]);
    expect(archive.jali[0]?.benchmark_eligibility).toBe("EXCLUDED_CODEBOOK_VERSION");
    expect(archive.stats.saved_review_count).toBe(1);
    expect(archive.stats.codebook_version_session_count).toBe(1);
    expect(archive.stats.reviewed_session_count).toBe(0);
    expect(archive.stats.jali_annotation_count).toBe(0);
    expect(archive.stats.jali_error_annotation_count).toBe(0);
  });

  it("keeps saved v2.1 codes unconverted beside current ones, and counts the v2.1 review only as a codebook exclusion", () => {
    const review = (version: string, code: string) => ({
      sheikh_confidence: "certain",
      session_kind: "real", codebook_version: version,
      annotations: [{ word_index: 0, error_code: code, jali_degree: "radd", scope: "JALI" }],
    });
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_v21", status: "REVIEWED", teacherReviewJson: review("v2.1", "jali_05") },
      { ...baseRow, submissionUid: "sub_current", status: "REVIEWED", teacherReviewJson: review(JALI_CODEBOOK_VERSION, "jali_chg_haraka") },
    ]);

    expect(archive.jali.map((s) => s.jali_annotations[0]?.error_code)).toEqual(["jali_05", "jali_chg_haraka"]);
    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "EXCLUDED_CODEBOOK_VERSION",
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
    ]);
    expect(archive.stats.saved_review_count).toBe(2);
    expect(archive.stats.codebook_version_session_count).toBe(1);
    expect(archive.stats.reviewed_session_count).toBe(1);
    expect(archive.stats.jali_error_annotation_count).toBe(1);
  });

  const kindReview = (extra: Record<string, unknown>) => ({
    sheikh_confidence: "certain",
    codebook_version: JALI_CODEBOOK_VERSION,
    annotations: [
      { word_index: 0, error_code: "jali_05", jali_degree: "radd", scope: "JALI" },
      { word_index: 1, error_code: "khafi_ghonna", scope: "KHAFI" },
    ],
    ...extra,
  });

  it("marks dev_test sessions EXCLUDED_DEV_TEST, keeps them in the archive, and counts them separately", () => {
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_real", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_dev", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "dev_test" }) },
    ]);

    expect(archive.stats.reviewed_session_count).toBe(1);
    expect(archive.stats.dev_test_session_count).toBe(1);
    expect(archive.stats.uncertain_session_count).toBe(0);
    expect(archive.stats.jali_annotation_count).toBe(1);
    expect(archive.stats.khafi_annotation_count).toBe(1);
    expect(archive.jali).toHaveLength(2);
    expect(archive.khafi).toHaveLength(2);
    expect(archive.jali[1]?.human_review.session_kind).toBe("dev_test");
    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
      "EXCLUDED_DEV_TEST",
    ]);
  });

  it("labels a dev_test session that is also uncertain EXCLUDED_DEV_TEST and counts it once", () => {
    const archive = buildReviewedArchive([
      { ...baseRow, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "dev_test", sheikh_confidence: "uncertain" }) },
    ]);

    expect(archive.jali[0]?.benchmark_eligibility).toBe("EXCLUDED_DEV_TEST");
    expect(archive.stats.dev_test_session_count).toBe(1);
    expect(archive.stats.uncertain_session_count).toBe(0);
    expect(archive.stats.reviewed_session_count).toBe(0);
    expect(archive.eligibility).toBe("BLOCKED_NO_REVIEWED_SESSIONS");
  });

  it("marks reviews saved without session_kind EXCLUDED_LEGACY_NO_SESSION_KIND before any other label", () => {
    const { session_kind: _omitted, ...legacy } = kindReview({ session_kind: "real" });
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_legacy_certain", status: "REVIEWED", teacherReviewJson: legacy },
      { ...baseRow, submissionUid: "sub_legacy_uncertain", status: "REVIEWED", teacherReviewJson: { ...legacy, sheikh_confidence: "uncertain" } },
    ]);

    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "EXCLUDED_LEGACY_NO_SESSION_KIND",
      "EXCLUDED_LEGACY_NO_SESSION_KIND",
    ]);
    expect(archive.jali[0]?.human_review.session_kind).toBeNull();
    expect(archive.stats.legacy_no_session_kind_count).toBe(2);
    expect(archive.stats.uncertain_session_count).toBe(0);
    expect(archive.stats.reviewed_session_count).toBe(0);
    expect(archive.stats.jali_annotation_count).toBe(0);
    expect(archive.jali).toHaveLength(2);
  });

  it("marks reviews saved under a non-current codebook_version EXCLUDED_CODEBOOK_VERSION, keeps them, and counts them separately", () => {
    const { codebook_version: _omitted, ...noVersion } = kindReview({ session_kind: "real" });
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_current", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_old_version", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real", codebook_version: "v2.1" }) },
      { ...baseRow, submissionUid: "sub_no_version", status: "REVIEWED", teacherReviewJson: noVersion },
    ]);

    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
      "EXCLUDED_CODEBOOK_VERSION",
      "EXCLUDED_CODEBOOK_VERSION",
    ]);
    expect(archive.jali).toHaveLength(3);
    expect(archive.stats.saved_review_count).toBe(3);
    expect(archive.stats.codebook_version_session_count).toBe(2);
    expect(archive.stats.reviewed_session_count).toBe(1);
  });

  it("marks sessions whose saved ayah text differs from shared/ayahTexts.json EXCLUDED_AYAH_TEXT_MISMATCH, keeps them, and counts them separately", () => {
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_matching", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_mismatch", ayahText: "نص لا يطابق ملف الآيات", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
    ]);

    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
      "EXCLUDED_AYAH_TEXT_MISMATCH",
    ]);
    expect(archive.jali[1]?.reference.ayah_text).toBe("نص لا يطابق ملف الآيات");
    expect(archive.stats.saved_review_count).toBe(2);
    expect(archive.stats.ayah_text_mismatch_session_count).toBe(1);
    expect(archive.stats.reviewed_session_count).toBe(1);
  });

  const blockedAi = {
    candidate_proposal: {
      approval_state: "PENDING_EXPERT_REVIEW",
      v42_alignment: { status: "BLOCKED_ALIGNMENT", error_code: "REFERENCE_INDEX_MISMATCH" },
    },
  };

  it("marks sessions whose AI proposal has no completed alignment EXCLUDED_ALIGNMENT_NOT_COMPLETED, keeps them, and counts them separately", () => {
    const archive = buildReviewedArchive([
      { ...baseRow, submissionUid: "sub_blocked", aiSuggestionJson: blockedAi, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_no_status", aiSuggestionJson: { candidate_proposal: { approval_state: "PENDING_EXPERT_REVIEW" } }, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_ai_not_run", aiStatus: "NOT_RUN", aiSuggestionJson: null, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_completed", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
    ]);

    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "EXCLUDED_ALIGNMENT_NOT_COMPLETED",
      "EXCLUDED_ALIGNMENT_NOT_COMPLETED",
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
    ]);
    expect(archive.jali).toHaveLength(4);
    expect(archive.jali[0]?.provenance.ai_evidence).toEqual(blockedAi);
    expect(archive.stats.saved_review_count).toBe(4);
    expect(archive.stats.alignment_not_completed_session_count).toBe(2);
    expect(archive.stats.reviewed_session_count).toBe(2);
  });

  it("labels a session with a blocked alignment and a mismatching ayah text EXCLUDED_AYAH_TEXT_MISMATCH, counted once", () => {
    const archive = buildReviewedArchive([
      { ...baseRow, ayahText: "نص لا يطابق ملف الآيات", aiSuggestionJson: blockedAi, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
    ]);

    expect(archive.jali[0]?.benchmark_eligibility).toBe("EXCLUDED_AYAH_TEXT_MISMATCH");
    expect(archive.stats.ayah_text_mismatch_session_count).toBe(1);
    expect(archive.stats.alignment_not_completed_session_count).toBe(0);
  });

  it("keeps an index override session eligible, records its excluded word, and counts the sheikh's errors on it as the gate does", () => {
    const overriddenAi = {
      candidate_proposal: {
        approval_state: "PENDING_EXPERT_REVIEW",
        reference_verse: {},
        student_output: {},
        v42_alignment: { status: "COMPLETED", index_override: { applied: true, word_index: 1 } },
      },
    };
    const review = {
      sheikh_confidence: "certain",
      session_kind: "real",
      codebook_version: JALI_CODEBOOK_VERSION,
      annotations: [
        { word_index: 1, error_code: "jali_05", jali_degree: "radd", scope: "JALI" },
        { word_index: 0, error_code: "jali_03", jali_degree: "radd", scope: "JALI" },
        { word_index: 1, error_code: "khafi_ghonna", scope: "KHAFI" },
      ],
    };
    const rows = [
      { ...baseRow, submissionUid: "sub_overridden", aiSuggestionJson: overriddenAi, status: "REVIEWED", teacherReviewJson: review },
      { ...baseRow, submissionUid: "sub_plain", status: "REVIEWED", teacherReviewJson: review },
    ];
    const archive = buildReviewedArchive(rows);
    const gate = buildBenchmarkReadiness(rows);

    expect(archive.jali.map((s) => s.benchmark_eligibility)).toEqual([
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
      "CANDIDATE_ONLY_PENDING_BENCHMARK_GATE",
    ]);
    expect(archive.jali.map((s) => s.machine_excluded_word_indices)).toEqual([[1], []]);
    expect(archive.stats.jali_error_annotation_count).toBe(4);
    expect(archive.stats.machine_excluded_word_error_count).toBe(1);
    expect(gate.machine_excluded_word_error_count).toBe(archive.stats.machine_excluded_word_error_count);
  });

  it("keeps the machine's khafi signals beside the sheikh's khafi annotations, outside every JALI count", () => {
    const signal = { code: "khafi_madd", madd_type: "MONFASEL", word_index: 1, ref_value: 4, student_value: 2 };
    const withSignals = {
      candidate_proposal: {
        approval_state: "PENDING_EXPERT_REVIEW",
        reference_verse: {},
        student_output: {},
        v42_alignment: { status: "COMPLETED", operations: [], khafi_signals: { version: 1, signals: [signal] } },
      },
    };
    const rows = [
      { ...baseRow, submissionUid: "sub_signals", aiSuggestionJson: withSignals, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_plain", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
    ];
    const archive = buildReviewedArchive(rows);
    const plain = buildReviewedArchive([rows[1]!]);
    const gate = buildBenchmarkReadiness(rows);

    expect(archive.khafi.map((s) => s.machine_khafi_signals)).toEqual([[signal], []]);
    expect(archive.khafi[0]?.khafi_annotations.map((a: any) => a.error_code)).toEqual(["khafi_ghonna"]);
    expect(archive.stats.jali_error_annotation_count).toBe(2 * plain.stats.jali_error_annotation_count);
    expect(archive.stats.khafi_annotation_count).toBe(2 * plain.stats.khafi_annotation_count);
    expect(gate.reviewed_session_count).toBe(2);
    expect(gate.positive_jali_session_count).toBe(2);
  });

  it("reaches the same eligibility counts as the benchmark gate on the same rows", () => {
    const { session_kind: _omitted, ...legacy } = kindReview({ session_kind: "real" });
    const rows = [
      { ...baseRow, submissionUid: "sub_eligible", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_uncertain", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real", sheikh_confidence: "uncertain" }) },
      { ...baseRow, submissionUid: "sub_dev", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "dev_test" }) },
      { ...baseRow, submissionUid: "sub_legacy", status: "REVIEWED", teacherReviewJson: legacy },
      { ...baseRow, submissionUid: "sub_old_version", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real", codebook_version: "v2.1" }) },
      { ...baseRow, submissionUid: "sub_mismatch", ayahText: "نص لا يطابق ملف الآيات", status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
      { ...baseRow, submissionUid: "sub_alignment", aiSuggestionJson: blockedAi, status: "REVIEWED", teacherReviewJson: kindReview({ session_kind: "real" }) },
    ];
    const archive = buildReviewedArchive(rows);
    const gate = buildBenchmarkReadiness(rows);
    const counters = [
      "reviewed_session_count",
      "uncertain_session_count",
      "dev_test_session_count",
      "legacy_no_session_kind_count",
      "codebook_version_session_count",
      "ayah_text_mismatch_session_count",
      "alignment_not_completed_session_count",
    ] as const;

    for (const counter of counters) {
      expect(archive.stats[counter], counter).toBe(1);
      expect(gate[counter], counter).toBe(archive.stats[counter]);
    }
    // المؤهلة مع جلسات أسباب الاستبعاد الستة تساوي كل المراجعات المحفوظة
    const total = counters.reduce((sum, counter) => sum + archive.stats[counter], 0);
    expect(total).toBe(archive.stats.saved_review_count);
  });
});
