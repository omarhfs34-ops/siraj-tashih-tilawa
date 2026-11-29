import { describe, expect, it } from "vitest";
import { isHumanReviewComplete, redactAiBeforeHumanReview } from "./reviewVisibility";

describe("human-first AI visibility", () => {
  const row = {
    status: "READY_FOR_TEACHER",
    aiStatus: "PROPOSED_PENDING_EXPERT_REVIEW",
    aiSuggestionJson: { candidate_proposal: { v42_alignment: { operations: [{ affected_word_indices: [2] }] } } },
  };

  it("does not consider a ready session human-reviewed", () => {
    expect(isHumanReviewComplete("READY_FOR_TEACHER")).toBe(false);
    expect(isHumanReviewComplete("REVIEWED")).toBe(true);
  });

  it("redacts AI status and payload before review", () => {
    expect(redactAiBeforeHumanReview(row)).toMatchObject({
      status: "READY_FOR_TEACHER",
      aiStatus: "NOT_RUN",
      aiSuggestionJson: null,
    });
  });

  it("preserves AI evidence after human review", () => {
    const reviewed = { ...row, status: "REVIEWED" };
    expect(redactAiBeforeHumanReview(reviewed)).toEqual(reviewed);
  });
});
