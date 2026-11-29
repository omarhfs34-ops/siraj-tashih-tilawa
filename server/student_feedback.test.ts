import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

function createPublicContext(): TrpcContext {
  return {
    user: null,
    req: {
      protocol: "https",
      headers: {},
    } as TrpcContext["req"],
    res: {
      clearCookie: () => {},
    } as TrpcContext["res"],
  };
}

describe("submissions.listForStudent", () => {
  it("returns an array of student submissions without leaking unverified AI as final judgement", async () => {
    const ctx = createPublicContext();
    const caller = appRouter.createCaller(ctx);

    const result = await caller.submissions.listForStudent({
      studentName: "عمر (طالب تجريبي)",
    });

    expect(Array.isArray(result)).toBe(true);
    for (const item of result) {
      expect(item.studentName).toBe("عمر (طالب تجريبي)");
      expect(["NOT_RUN", "PROPOSED_PENDING_EXPERT_REVIEW", "BLOCKED_AMBIGUOUS", "ERROR"]).toContain(item.aiStatus);
    }
  });
});
