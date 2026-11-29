import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";

const state = vi.hoisted(() => ({
  row: null as Record<string, any> | null,
  updates: [] as Record<string, unknown>[],
}));

vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => (state.row ? [{ ...state.row }] : []),
        }),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          state.updates.push(values);
          state.row = { ...state.row, ...values };
        },
      }),
    }),
  }),
}));

vi.mock("./storage", () => ({
  storageGetSignedUrl: vi.fn(async (key: string) => `https://signed.invalid/${key}`),
  storagePut: vi.fn(),
}));

vi.mock("./workerInvocation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./workerInvocation")>()),
  runWorker: vi.fn(),
}));

import { AI_RUNS_DIR, runWorker } from "./workerInvocation";
import { runAiProcessingOnSubmission } from "./db";

process.env.DATABASE_URL = "mysql://test-only.invalid/none";

const workerMock = vi.mocked(runWorker);
const AI_OUT_FILE = path.join(AI_RUNS_DIR, "sub_guard_test_ai.json");
const AI_WORK_DIR = path.join(AI_RUNS_DIR, "sub_guard_test_work");
const REVIEWED_AT = new Date("2026-10-14T10:00:00Z");
const TEACHER_REVIEW = { teacher_alias: "t1", device_id: "d1", codebook_version: "v1", annotations: [] };

function row(overrides: Record<string, unknown> = {}) {
  return {
    submissionUid: "sub_guard_test",
    surahNumber: 1,
    ayahNumber: 5,
    audioUrl: "/local-storage/recitations/sub_guard_test.webm",
    status: "REVIEWED",
    aiStatus: "NOT_RUN",
    aiSuggestionJson: null,
    teacherReviewJson: TEACHER_REVIEW,
    reviewedAt: REVIEWED_AT,
    ...overrides,
  };
}

function expectReviewUntouched() {
  expect(state.row?.status).toBe("REVIEWED");
  expect(state.row?.teacherReviewJson).toEqual(TEACHER_REVIEW);
  expect(state.row?.reviewedAt).toBe(REVIEWED_AT);
  for (const update of state.updates) {
    expect(update).not.toHaveProperty("status");
    expect(update).not.toHaveProperty("teacherReviewJson");
    expect(update).not.toHaveProperty("reviewedAt");
  }
}

beforeEach(() => {
  state.updates = [];
  workerMock.mockReset();
});

afterEach(() => {
  fs.rmSync(AI_OUT_FILE, { force: true });
  fs.rmSync(AI_WORK_DIR, { recursive: true, force: true });
});

describe("runAiProcessingOnSubmission on a REVIEWED submission", () => {
  it("keeps status REVIEWED and the teacher review intact when the worker succeeds", async () => {
    state.row = row();
    // يكتب العامل المزيّف ما يكتبه الحقيقي: نسخة الصوت في المجلد المؤقت، وملف الناتج
    workerMock.mockImplementation(async (params) => {
      fs.mkdirSync(params.tempDir, { recursive: true });
      fs.writeFileSync(`${params.tempDir}/input_audio.download`, "audio copy (test)");
      fs.writeFileSync(params.outFile, JSON.stringify({ ai_status: "PROPOSED_PENDING_EXPERT_REVIEW" }));
      return { stdout: "", stderr: "" };
    });

    await runAiProcessingOnSubmission("sub_guard_test");

    expect(workerMock).toHaveBeenCalledTimes(1);
    expect(state.row?.aiStatus).toBe("PROPOSED_PENDING_EXPERT_REVIEW");
    expectReviewUntouched();
    // المرحلة 7: لا تبقى نسخة الصوت ولا ملف الناتج بعد التشغيل
    expect(fs.existsSync(AI_WORK_DIR)).toBe(false);
    expect(fs.existsSync(AI_OUT_FILE)).toBe(false);
  });

  it("keeps status REVIEWED and the teacher review intact when the worker fails", async () => {
    state.row = row();
    workerMock.mockImplementation(async (params) => {
      fs.mkdirSync(params.tempDir, { recursive: true });
      fs.writeFileSync(`${params.tempDir}/input_audio.download`, "audio copy (test)");
      throw new Error("worker crashed");
    });

    await runAiProcessingOnSubmission("sub_guard_test");

    expect(state.row?.aiStatus).toBe("ERROR");
    expect(state.row?.aiSuggestionJson).toEqual({ error: "worker crashed" });
    expectReviewUntouched();
    // المرحلة 7: ولا بعد فشل العامل
    expect(fs.existsSync(AI_WORK_DIR)).toBe(false);
  });
});

describe("runAiProcessingOnSubmission on a submission that is not REVIEWED", () => {
  it.each(["LOCAL_ONLY", "SUBMITTED", "QUEUED_FOR_AI", "READY_FOR_TEACHER"])(
    "rejects status %s without calling the worker or writing anything",
    async (status) => {
      state.row = row({ status, teacherReviewJson: null, reviewedAt: null });

      await expect(runAiProcessingOnSubmission("sub_guard_test")).rejects.toThrow(/expected REVIEWED/);

      expect(workerMock).not.toHaveBeenCalled();
      expect(state.updates).toEqual([]);
      expect(state.row?.status).toBe(status);
    },
  );
});
