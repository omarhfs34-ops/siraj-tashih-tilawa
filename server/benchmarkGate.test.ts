import { describe, expect, it } from "vitest";
import { buildBenchmarkReadiness } from "./benchmarkGate";
import { JALI_CODEBOOK_VERSION } from "@shared/jaliCodebook";
import { getAyahText } from "@shared/ayahTexts";

const AYAH_TEXT = getAyahText(1, 5);
if (AYAH_TEXT === null) throw new Error("shared/ayahTexts.json has no text for 1:5");

const COMPLETED_AI = { candidate_proposal: { reference_verse: {}, student_output: {}, v42_alignment: { status: "COMPLETED" } } };

function row(uid: string, review: any, withAi = true, ai: unknown = COMPLETED_AI) {
  return {
    submissionUid: uid,
    status: "REVIEWED",
    aiStatus: "PROPOSED_PENDING_EXPERT_REVIEW",
    surahNumber: 1,
    ayahNumber: 5,
    ayahText: AYAH_TEXT,
    aiSuggestionJson: withAi ? ai : null,
    teacherReviewJson: review,
  };
}

describe("buildBenchmarkReadiness", () => {
  it("blocks current no-JALI data", () => {
    const result = buildBenchmarkReadiness([
      row("sub_khafi", {
        session_kind: "real",
        codebook_version: JALI_CODEBOOK_VERSION,
        annotations: [{ word_index: 0, error_code: "khafi_ghonna", scope: "KHAFI" }],
      }),
    ]);

    expect(result.readiness_status).toBe("BLOCKED_NO_JALI_LABELS");
    expect(result.metric_status).toBe("NOT_COMPUTABLE");
    expect(result.jali_labeled_session_count).toBe(0);
  });

  it("requires both clean and positive JALI sessions", () => {
    const result = buildBenchmarkReadiness([
      row("sub_positive", { session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_clean", { session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: -1, annotation_unit: "SESSION", error_code: "jali_00", scope: "JALI" }] }),
      row("sub_extra", { session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 1, error_code: "jali_03", scope: "JALI" }] }),
    ]);

    expect(result.positive_jali_session_count).toBe(2);
    expect(result.clean_jali_session_count).toBe(1);
    expect(result.readiness_status).toBe("BLOCKED_MISSING_PROVENANCE");
  });

  it("never treats KHAFI as a JALI clean or positive session", () => {
    const result = buildBenchmarkReadiness([
      row("sub_one", { session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "khafi_qalqala", scope: "KHAFI" }] }),
      row("sub_two", { session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "khafi_ghonna", scope: "KHAFI" }] }),
      row("sub_three", { session_kind: "real", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "khafi_tafkheem", scope: "KHAFI" }] }),
    ]);

    expect(result.jali_labeled_session_count).toBe(0);
    expect(result.positive_jali_session_count).toBe(0);
    expect(result.clean_jali_session_count).toBe(0);
    expect(result.readiness_status).toBe("BLOCKED_NO_JALI_LABELS");
  });

  it("opens only after JALI, AI evidence, codebook, and provenance conditions pass", () => {
    const result = buildBenchmarkReadiness([
      row("sub_positive_1", { session_kind: "real", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_positive_2", { session_kind: "real", teacher_alias: "teacher-02", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 1, error_code: "jali_03", scope: "JALI" }] }),
      row("sub_clean", { session_kind: "real", teacher_alias: "teacher-01", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: -1, annotation_unit: "SESSION", error_code: "jali_00", scope: "JALI" }] }),
    ]);

    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
    expect(result.metric_status).toBe("METRICS_MAY_BE_RUN_AFTER_FREEZE");
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
  });

  it("does not count a word-level jali_00 as a clean session", () => {
    const result = buildBenchmarkReadiness([
      row("sub_word_level_ok", { session_kind: "real", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, annotation_unit: "WORD", error_code: "jali_00", scope: "JALI" }] }),
    ]);

    expect(result.jali_labeled_session_count).toBe(1);
    expect(result.clean_jali_session_count).toBe(0);
  });

  it("excludes uncertain sessions from every gate count and reports them separately", () => {
    const result = buildBenchmarkReadiness([
      row("sub_uncertain_positive", { session_kind: "real", sheikh_confidence: "uncertain", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_uncertain_clean", { session_kind: "real", sheikh_confidence: "uncertain", teacher_alias: "teacher-02", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: -1, annotation_unit: "SESSION", error_code: "jali_00", scope: "JALI" }] }),
    ]);

    expect(result.uncertain_session_count).toBe(2);
    expect(result.reviewed_session_count).toBe(0);
    expect(result.jali_labeled_session_count).toBe(0);
    expect(result.positive_jali_session_count).toBe(0);
    expect(result.clean_jali_session_count).toBe(0);
    expect(result.ai_evidence_session_count).toBe(0);
    expect(result.teacher_alias_count).toBe(0);
    expect(result.device_id_count).toBe(0);
    expect(result.readiness_status).toBe("BLOCKED_NO_REVIEWED_SESSIONS");
  });

  it("does not let an uncertain session change the counts of a ready gate", () => {
    const result = buildBenchmarkReadiness([
      row("sub_positive_1", { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_positive_2", { session_kind: "real", sheikh_confidence: "probable", teacher_alias: "teacher-02", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 1, error_code: "jali_03", scope: "JALI" }] }),
      row("sub_clean", { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-01", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: -1, annotation_unit: "SESSION", error_code: "jali_00", scope: "JALI" }] }),
      row("sub_uncertain", { session_kind: "real", sheikh_confidence: "uncertain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] }),
    ]);

    expect(result.reviewed_session_count).toBe(3);
    expect(result.positive_jali_session_count).toBe(2);
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
    expect(result.uncertain_session_count).toBe(1);
    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
  });

  const readyRows = () => [
    row("sub_positive_1", { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "jali_05", scope: "JALI" }] }),
    row("sub_positive_2", { session_kind: "real", sheikh_confidence: "probable", teacher_alias: "teacher-02", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 1, error_code: "jali_03", scope: "JALI" }] }),
    row("sub_clean", { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-01", device_id: "device-02", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: -1, annotation_unit: "SESSION", error_code: "jali_00", scope: "JALI" }] }),
  ];

  it("excludes dev_test sessions from every gate count and reports them separately", () => {
    const result = buildBenchmarkReadiness([
      ...readyRows(),
      row("sub_dev_positive", { session_kind: "dev_test", sheikh_confidence: "certain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_dev_clean", { session_kind: "dev_test", sheikh_confidence: "certain", teacher_alias: "teacher-04", device_id: "device-04", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: -1, annotation_unit: "SESSION", error_code: "jali_00", scope: "JALI" }] }),
    ]);

    expect(result.dev_test_session_count).toBe(2);
    expect(result.reviewed_session_count).toBe(3);
    expect(result.jali_labeled_session_count).toBe(3);
    expect(result.positive_jali_session_count).toBe(2);
    expect(result.clean_jali_session_count).toBe(1);
    expect(result.ai_evidence_session_count).toBe(3);
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
    expect(result.uncertain_session_count).toBe(0);
    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
  });

  it("counts a dev_test session that is also uncertain once, as dev_test", () => {
    const result = buildBenchmarkReadiness([
      row("sub_dev_uncertain", { session_kind: "dev_test", sheikh_confidence: "uncertain", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 0, error_code: "jali_05", scope: "JALI" }] }),
    ]);

    expect(result.dev_test_session_count).toBe(1);
    expect(result.uncertain_session_count).toBe(0);
    expect(result.reviewed_session_count).toBe(0);
    expect(result.readiness_status).toBe("BLOCKED_NO_REVIEWED_SESSIONS");
  });

  it("excludes reviews saved without session_kind from every gate count and reports them separately", () => {
    const result = buildBenchmarkReadiness([
      ...readyRows(),
      row("sub_legacy_certain", { sheikh_confidence: "certain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_legacy_uncertain", { sheikh_confidence: "uncertain", teacher_alias: "teacher-04", device_id: "device-04", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] }),
    ]);

    expect(result.legacy_no_session_kind_count).toBe(2);
    expect(result.uncertain_session_count).toBe(0);
    expect(result.dev_test_session_count).toBe(0);
    expect(result.reviewed_session_count).toBe(3);
    expect(result.positive_jali_session_count).toBe(2);
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
  });

  it("excludes reviews with a codebook version other than the current one and reports them separately", () => {
    const result = buildBenchmarkReadiness([
      ...readyRows(),
      row("sub_old_codebook", { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: "v2.0", annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] }),
      row("sub_old_codebook_uncertain", { session_kind: "real", sheikh_confidence: "uncertain", teacher_alias: "teacher-04", device_id: "device-04", codebook_version: "v2.0", annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] }),
    ]);

    expect(result.codebook_version_session_count).toBe(1);
    expect(result.uncertain_session_count).toBe(1);
    expect(result.ayah_text_mismatch_session_count).toBe(0);
    expect(result.reviewed_session_count).toBe(3);
    expect(result.positive_jali_session_count).toBe(2);
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
  });

  it("excludes reviews whose saved ayah text differs from ayahTexts.json and reports them separately", () => {
    const mismatch = { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] };
    const result = buildBenchmarkReadiness([
      ...readyRows(),
      { ...row("sub_text_mismatch", mismatch), ayahText: "نص تجريبي غير قرآني" },
      { ...row("sub_text_mismatch_old_codebook", { ...mismatch, codebook_version: "v2.0" }), ayahText: "نص تجريبي غير قرآني" },
    ]);

    expect(result.ayah_text_mismatch_session_count).toBe(1);
    expect(result.codebook_version_session_count).toBe(1);
    expect(result.reviewed_session_count).toBe(3);
    expect(result.positive_jali_session_count).toBe(2);
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
  });

  it("excludes sessions whose AI proposal has no completed alignment from every gate count and reports them separately", () => {
    const review = { session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: JALI_CODEBOOK_VERSION, annotations: [{ word_index: 2, error_code: "jali_05", scope: "JALI" }] };
    const blocked = { candidate_proposal: { reference_verse: {}, student_output: {}, v42_alignment: { status: "BLOCKED_ALIGNMENT", error_code: "REFERENCE_INDEX_MISMATCH" } } };
    const noStatus = { candidate_proposal: { reference_verse: {}, student_output: {} } };
    const result = buildBenchmarkReadiness([
      ...readyRows(),
      row("sub_blocked", review, true, blocked),
      row("sub_no_status", { ...review, teacher_alias: "teacher-04", device_id: "device-04" }, true, noStatus),
    ]);

    expect(result.alignment_not_completed_session_count).toBe(2);
    expect(result.reviewed_session_count).toBe(3);
    expect(result.positive_jali_session_count).toBe(2);
    expect(result.ai_evidence_session_count).toBe(3);
    expect(result.teacher_alias_count).toBe(2);
    expect(result.device_id_count).toBe(2);
    expect(result.readiness_status).toBe("READY_FOR_PRE_REGISTERED_METRICS_ONLY");
  });

  it("keeps an index override session eligible, but an error on the word the machine does not judge neither makes it positive nor is lost from the count", () => {
    const overridden = { candidate_proposal: { reference_verse: {}, student_output: {}, v42_alignment: { status: "COMPLETED", index_override: { applied: true, word_index: 2 } } } };
    const review = (annotations: unknown[]) => ({ session_kind: "real", sheikh_confidence: "certain", teacher_alias: "teacher-03", device_id: "device-03", codebook_version: JALI_CODEBOOK_VERSION, annotations });
    const result = buildBenchmarkReadiness([
      ...readyRows(),
      row("sub_only_excluded", review([{ word_index: 2, error_code: "jali_05", scope: "JALI" }]), true, overridden),
      row("sub_excluded_and_other", review([
        { word_index: 2, error_code: "jali_05", scope: "JALI" },
        { word_index: 0, error_code: "jali_03", scope: "JALI" },
      ]), true, overridden),
    ]);

    expect(result.reviewed_session_count).toBe(5);
    expect(result.alignment_not_completed_session_count).toBe(0);
    expect(result.positive_jali_session_count).toBe(3);
    expect(result.machine_excluded_word_error_count).toBe(2);
  });
});
