import { describe, expect, it } from "vitest";
import { buildReviewAudit } from "./reviewAudit";

const input = {
  submissionUid: "sub_audit",
  aiStatus: "PROPOSED_PENDING_EXPERT_REVIEW",
  aiSuggestionJson: {
    candidate_proposal: {
      v42_alignment: {
        status: "COMPLETED",
        operations: [
          { display_type: "replace", affected_word_indices: [2] },
          { display_type: "insert", affected_word_indices: [4, 5] },
        ],
      },
    },
  },
};

describe("buildReviewAudit", () => {
  it("blocks comparison before a human review", () => {
    const result = buildReviewAudit({ ...input, teacherReviewJson: null });
    expect(result.comparison_status).toBe("PENDING_HUMAN_REVIEW");
    expect(result.metric_status).toBe("NOT_COMPUTABLE");
    expect(result.ai_status).toBe("HIDDEN_UNTIL_HUMAN_REVIEW");
    expect(result.ai_operation_count).toBe(0);
    expect(result.ai_word_indices).toEqual([]);
  });

  it("does not treat KHAFI-only review as a JALI benchmark", () => {
    const result = buildReviewAudit({
      ...input,
      teacherReviewJson: {
        annotations: [
          { word_index: 2, error_code: "khafi_ghonna", scope: "KHAFI" },
        ],
      },
    });
    expect(result.comparison_status).toBe("BLOCKED_NO_JALI_HUMAN_LABELS");
    expect(result.metric_status).toBe("NOT_COMPUTABLE");
  });

  it("reports word overlap descriptively without calling it accuracy", () => {
    const result = buildReviewAudit({
      ...input,
      teacherReviewJson: {
        annotations: [
          { word_index: 2, error_code: "jali_03", scope: "JALI" },
          { word_index: 7, error_code: "jali_00", scope: "JALI" },
        ],
      },
    });
    expect(result.comparison_status).toBe("DESCRIPTIVE_WORD_OVERLAP_ONLY");
    expect(result.metric_status).toBe("NOT_A_BENCHMARK_METRIC");
    expect(result.descriptive_word_overlap).toEqual([2]);
    expect(result.ai_only_word_indices).toEqual([4, 5]);
    expect(result.human_only_word_indices).toEqual([]);
  });

  const jaliReview = {
    annotations: [
      { word_index: 2, error_code: "jali_03", scope: "JALI" },
      { word_index: 6, error_code: "jali_05", scope: "JALI" },
    ],
  };

  it("shows the AI as unavailable, not as missing the sheikh's errors, when the alignment did not complete", () => {
    const result = buildReviewAudit({
      ...input,
      aiSuggestionJson: {
        candidate_proposal: {
          v42_alignment: { status: "BLOCKED_ALIGNMENT", error_code: "REFERENCE_INDEX_MISMATCH", operations: [] },
        },
      },
      teacherReviewJson: jaliReview,
    });
    expect(result.comparison_status).toBe("BLOCKED_AI_ALIGNMENT_NOT_COMPLETED");
    expect(result.metric_status).toBe("NOT_COMPUTABLE");
    expect(result.ai_operation_count).toBeNull();
    expect(result.ai_alignment_status).toBe("BLOCKED_ALIGNMENT");
    expect(result.ai_alignment_error_code).toBe("REFERENCE_INDEX_MISMATCH");
    expect(result.human_jali_error_count).toBe(2);
    expect(result.human_word_indices).toEqual([2, 6]);
    expect(result.human_only_word_indices).toEqual([]);
    expect(result.descriptive_word_overlap).toEqual([]);
  });

  it("leaves the word the machine does not judge out of both sides and counts the sheikh's errors on it", () => {
    const result = buildReviewAudit({
      ...input,
      aiSuggestionJson: {
        candidate_proposal: {
          v42_alignment: {
            status: "COMPLETED",
            index_override: { applied: true, word_index: 6 },
            operations: [
              { display_type: "replace", affected_word_indices: [2] },
              { display_type: "replace", affected_word_indices: [5, 6], index_override_partial: true },
            ],
          },
        },
      },
      teacherReviewJson: jaliReview,
    });
    expect(result.comparison_status).toBe("DESCRIPTIVE_WORD_OVERLAP_ONLY");
    expect(result.machine_excluded_word_indices).toEqual([6]);
    expect(result.human_jali_error_on_excluded_word_count).toBe(1);
    expect(result.human_jali_error_count).toBe(2);
    expect(result.ai_word_indices).toEqual([2, 5]);
    expect(result.human_word_indices).toEqual([2]);
    expect(result.descriptive_word_overlap).toEqual([2]);
    expect(result.ai_only_word_indices).toEqual([5]);
    expect(result.human_only_word_indices).toEqual([]);
  });

  it("leaves the khafi signals out of the AI word indices", () => {
    const result = buildReviewAudit({
      ...input,
      aiSuggestionJson: {
        candidate_proposal: {
          v42_alignment: {
            status: "COMPLETED",
            operations: [{ display_type: "replace", affected_word_indices: [2] }],
            khafi_signals: { version: 1, signals: [{ code: "khafi_madd", madd_type: "MONFASEL", word_index: 6, ref_value: 4, student_value: 2 }] },
          },
        },
      },
      teacherReviewJson: jaliReview,
    });
    expect(result.ai_operation_count).toBe(1);
    expect(result.ai_word_indices).toEqual([2]);
    expect(result.human_only_word_indices).toEqual([6]);
  });

  it("excludes no word when no override applies", () => {
    const result = buildReviewAudit({ ...input, teacherReviewJson: jaliReview });
    expect(result.machine_excluded_word_indices).toEqual([]);
    expect(result.human_jali_error_on_excluded_word_count).toBe(0);
    expect(result.human_word_indices).toEqual([2, 6]);
  });

  it("measures the raw operations, not the word boundary corrected ones", () => {
    const result = buildReviewAudit({
      ...input,
      aiSuggestionJson: {
        candidate_proposal: {
          v42_alignment: {
            status: "COMPLETED",
            operations: [
              { display_type: "insert", affected_word_indices: [4, 5] },
              { display_type: "delete", affected_word_indices: [6] },
            ],
            operations_corrected: [
              { display_type: "replace", affected_word_indices: [5], boundary_corrected: true },
              { display_type: "replace", affected_word_indices: [6], boundary_corrected: true },
              { display_type: "replace", affected_word_indices: [7] },
            ],
          },
        },
      },
      teacherReviewJson: jaliReview,
    });
    expect(result.ai_operation_count).toBe(2);
    expect(result.ai_word_indices).toEqual([4, 5, 6]);
    expect(result.descriptive_word_overlap).toEqual([6]);
    expect(result.ai_only_word_indices).toEqual([4, 5]);
    expect(result.human_only_word_indices).toEqual([2]);
  });

  it("shows the AI as unavailable when no AI output exists at all", () => {
    const result = buildReviewAudit({ ...input, aiStatus: "NOT_RUN", aiSuggestionJson: null, teacherReviewJson: jaliReview });
    expect(result.comparison_status).toBe("BLOCKED_AI_ALIGNMENT_NOT_COMPLETED");
    expect(result.ai_alignment_status).toBe("MISSING");
    expect(result.ai_operation_count).toBeNull();
    expect(result.human_only_word_indices).toEqual([]);
  });
});
