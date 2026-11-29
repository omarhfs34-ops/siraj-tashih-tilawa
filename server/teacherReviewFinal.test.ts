import { describe, it, expect, vi, beforeEach } from "vitest";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import type { SQL } from "drizzle-orm";

const state = vi.hoisted(() => ({
  row: null as Record<string, any> | null,
  staleRead: null as Record<string, any> | null,
  updates: [] as Record<string, unknown>[],
  whereConditions: [] as unknown[],
}));

vi.mock("drizzle-orm/mysql2", () => ({
  drizzle: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: async () => {
            const source = state.staleRead ?? state.row;
            state.staleRead = null;
            return source ? [{ ...source }] : [];
          },
        }),
      }),
    }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: async (condition: unknown) => {
          state.whereConditions.push(condition);
          const matches = state.row?.status === "READY_FOR_TEACHER" && state.row?.reviewedAt == null;
          if (matches) {
            state.updates.push(values);
            state.row = { ...state.row, ...values };
          }
          return [{ affectedRows: matches ? 1 : 0 }, []];
        },
      }),
    }),
  }),
}));

vi.mock("./storage", () => ({
  storageGetSignedUrl: vi.fn(),
  storagePut: vi.fn(),
}));

vi.mock("./workerInvocation", () => ({ runWorker: vi.fn() }));

import { updateTeacherReview } from "./db";

process.env.DATABASE_URL = "mysql://test-only.invalid/none";

const FIRST_REVIEW = { sheikh_confidence: "certain", teacher_alias: "teacher-01", device_id: "device-01", codebook_version: "v2.0", annotations: [] };
const SECOND_REVIEW = { sheikh_confidence: "uncertain", teacher_alias: "teacher-02", device_id: "device-02", codebook_version: "v2.0", annotations: [] };
const REVIEWED_AT = new Date("2026-10-14T10:00:00Z");

function row(overrides: Record<string, unknown> = {}) {
  return {
    submissionUid: "sub_final_test",
    status: "READY_FOR_TEACHER",
    aiStatus: "NOT_RUN",
    aiSuggestionJson: null,
    teacherReviewJson: null,
    teacherComment: null,
    reviewedAt: null,
    ...overrides,
  };
}

function expectFirstReviewKept() {
  expect(state.updates).toEqual([]);
  expect(state.row?.status).toBe("REVIEWED");
  expect(state.row?.teacherReviewJson).toEqual(FIRST_REVIEW);
  expect(state.row?.reviewedAt).toBe(REVIEWED_AT);
}

beforeEach(() => {
  state.updates = [];
  state.whereConditions = [];
  state.staleRead = null;
});

describe("updateTeacherReview on a READY_FOR_TEACHER submission", () => {
  it("saves the first review and guards the update with status and reviewedAt in WHERE", async () => {
    state.row = row();

    await updateTeacherReview({ submissionUid: "sub_final_test", teacherReviewJson: FIRST_REVIEW, teacherComment: "أحسنت" });

    expect(state.row?.status).toBe("REVIEWED");
    expect(state.row?.teacherReviewJson).toEqual(FIRST_REVIEW);
    expect(state.row?.reviewedAt).toBeInstanceOf(Date);

    const query = new MySqlDialect().sqlToQuery(state.whereConditions[0] as SQL);
    expect(query.sql).toContain("`status` = ?");
    expect(query.sql).toContain("`reviewedAt` is null");
    expect(query.params).toContain("READY_FOR_TEACHER");
  });
});

describe("updateTeacherReview never replaces a saved review", () => {
  it("rejects a second review of a REVIEWED submission and keeps the first one", async () => {
    state.row = row({ status: "REVIEWED", teacherReviewJson: FIRST_REVIEW, reviewedAt: REVIEWED_AT });

    await expect(
      updateTeacherReview({ submissionUid: "sub_final_test", teacherReviewJson: SECOND_REVIEW }),
    ).rejects.toThrow(/Teacher review is final/);

    expect(state.whereConditions).toEqual([]);
    expectFirstReviewKept();
  });

  it("rejects when a concurrent request reviewed the submission after the read", async () => {
    state.row = row({ status: "REVIEWED", teacherReviewJson: FIRST_REVIEW, reviewedAt: REVIEWED_AT });
    state.staleRead = row();

    await expect(
      updateTeacherReview({ submissionUid: "sub_final_test", teacherReviewJson: SECOND_REVIEW }),
    ).rejects.toThrow(/reviewed by another request/);

    expect(state.whereConditions).toHaveLength(1);
    expectFirstReviewKept();
  });

  it("rejects a READY_FOR_TEACHER submission that already carries a review", async () => {
    state.row = row({ teacherReviewJson: FIRST_REVIEW, reviewedAt: REVIEWED_AT });

    await expect(
      updateTeacherReview({ submissionUid: "sub_final_test", teacherReviewJson: SECOND_REVIEW }),
    ).rejects.toThrow(/Teacher review is final/);

    expect(state.updates).toEqual([]);
    expect(state.row?.teacherReviewJson).toEqual(FIRST_REVIEW);
    expect(state.row?.reviewedAt).toBe(REVIEWED_AT);
  });

  it.each(["LOCAL_ONLY", "SUBMITTED", "QUEUED_FOR_AI"])("rejects status %s", async (status) => {
    state.row = row({ status });

    await expect(
      updateTeacherReview({ submissionUid: "sub_final_test", teacherReviewJson: FIRST_REVIEW }),
    ).rejects.toThrow(/expected READY_FOR_TEACHER/);

    expect(state.updates).toEqual([]);
    expect(state.row?.status).toBe(status);
  });
});

describe("updateTeacherReview takes word text from the saved ayah text", () => {
  const review = (annotations: Record<string, unknown>[]) => ({ ...FIRST_REVIEW, annotations: annotations as any[] });

  it("saves the word text from the submission and ignores the browser text", async () => {
    state.row = row({ ayahText: "قلم كتاب دفتر" });

    await updateTeacherReview({
      submissionUid: "sub_final_test",
      teacherReviewJson: review([
        { word_index: 1, word_text: "نص من المتصفح", annotation_unit: "WORD", error_code: "jali_chg_letter", scope: "JALI" },
        { word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION", error_code: "khafi_ghonna", scope: "KHAFI" },
      ]),
    });

    const saved = state.row?.teacherReviewJson.annotations;
    expect(saved[0].word_text).toBe("كتاب");
    expect(saved[1]).toEqual({ word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION", error_code: "khafi_ghonna", scope: "KHAFI" });
  });

  it("rejects the whole review when a word_index is outside the ayah and saves nothing", async () => {
    state.row = row({ ayahText: "قلم كتاب دفتر" });

    await expect(updateTeacherReview({
      submissionUid: "sub_final_test",
      teacherReviewJson: review([
        { word_index: 0, annotation_unit: "WORD", error_code: "jali_chg_letter", scope: "JALI" },
        { word_index: 3, annotation_unit: "WORD", error_code: "jali_del_word", scope: "JALI" },
      ]),
    })).rejects.toThrow(/word_index 3 is outside the ayah/);

    expect(state.updates).toEqual([]);
    expect(state.row?.status).toBe("READY_FOR_TEACHER");
  });
});
