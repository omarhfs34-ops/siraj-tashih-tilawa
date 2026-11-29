export function isHumanReviewComplete(status: unknown): boolean {
  return status === "REVIEWED";
}

export function redactAiBeforeHumanReview<T extends {
  status: string;
  aiStatus: string;
  aiSuggestionJson: unknown;
}>(row: T): T {
  if (isHumanReviewComplete(row.status)) return row;
  return {
    ...row,
    aiStatus: "NOT_RUN",
    aiSuggestionJson: null,
  };
}
