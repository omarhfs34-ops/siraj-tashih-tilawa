import { describe, expect, it } from "vitest";
import { appRouter, reviewDataSchema } from "./routers";
import { JALI_CODEBOOK_VERSION } from "@shared/jaliCodebook";
import type { TrpcContext } from "./_core/context";

function caller() {
  const ctx: TrpcContext = {
    user: undefined,
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
  return appRouter.createCaller(ctx);
}

describe("review provenance gate", () => {
  it("rejects a review payload without teacher and device aliases before database access", async () => {
    await expect(
      caller().submissions.review({
        submissionUid: "sub_missing_provenance",
        reviewData: {
          sheikh_confidence: "certain",
          session_kind: "real",
          codebook_version: JALI_CODEBOOK_VERSION,
          annotations: [],
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects a malformed jali_00 annotation at the server boundary", async () => {
    await expect(
      caller().submissions.review({
        submissionUid: "sub_malformed_clean_label",
        reviewData: {
          sheikh_confidence: "certain",
          session_kind: "real",
          codebook_version: JALI_CODEBOOK_VERSION,
          teacher_alias: "teacher-01",
          device_id: "device-01",
          annotations: [
            {
              word_index: 0,
              word_text: "الكلمة",
              annotation_unit: "WORD",
              error_code: "jali_00",
              error_label_ar: "لا خطأ",
              scope: "JALI",
            },
          ],
        },
      }),
    ).rejects.toThrow();
  });

  it("rejects a review payload without sheikh_confidence", async () => {
    await expect(
      caller().submissions.review({
        submissionUid: "sub_missing_confidence",
        reviewData: {
          session_kind: "real",
          codebook_version: JALI_CODEBOOK_VERSION,
          teacher_alias: "teacher-01",
          device_id: "device-01",
          annotations: [
            { word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION", error_code: "jali_00", error_label_ar: "لا خطأ", scope: "JALI" },
          ],
        },
      }),
    ).rejects.toThrow();
  });

  it("accepts uncertain and rejects unknown confidence values", () => {
    const base = {
      session_kind: "real",
      codebook_version: JALI_CODEBOOK_VERSION,
      teacher_alias: "teacher-01",
      device_id: "device-01",
      annotations: [
        { word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION", error_code: "jali_00", error_label_ar: "لا خطأ", scope: "JALI" },
      ],
    };
    expect(reviewDataSchema.safeParse({ ...base, sheikh_confidence: "uncertain" }).success).toBe(true);
    expect(reviewDataSchema.safeParse({ ...base, sheikh_confidence: "unsure" }).success).toBe(false);
  });

  it("requires session_kind and accepts only real and dev_test", () => {
    const { session_kind: _omitted, ...withoutKind } = {
      sheikh_confidence: "certain",
      session_kind: "real",
      codebook_version: JALI_CODEBOOK_VERSION,
      teacher_alias: "teacher-01",
      device_id: "device-01",
      annotations: [
        { word_index: -1, word_text: "الجلسة كاملة", annotation_unit: "SESSION", error_code: "jali_00", error_label_ar: "لا خطأ", scope: "JALI" },
      ],
    };
    expect(reviewDataSchema.safeParse(withoutKind).success).toBe(false);
    expect(reviewDataSchema.safeParse({ ...withoutKind, session_kind: "real" }).success).toBe(true);
    expect(reviewDataSchema.safeParse({ ...withoutKind, session_kind: "dev_test" }).success).toBe(true);
    expect(reviewDataSchema.safeParse({ ...withoutKind, session_kind: "practice" }).success).toBe(false);
  });

  it("rejects a review with only KHAFI annotations", async () => {
    await expect(
      caller().submissions.review({
        submissionUid: "sub_khafi_only",
        reviewData: {
          sheikh_confidence: "certain",
          session_kind: "real",
          codebook_version: JALI_CODEBOOK_VERSION,
          teacher_alias: "teacher-01",
          device_id: "device-01",
          annotations: [
            { word_index: 0, word_text: "الكلمة", annotation_unit: "WORD", error_code: "khafi_ghonna", error_label_ar: "قصر الغنة", scope: "KHAFI" },
          ],
        },
      }),
    ).rejects.toThrow(/JALI judgment/);
  });

  it("rejects a review with no annotations at all", async () => {
    await expect(
      caller().submissions.review({
        submissionUid: "sub_no_annotations",
        reviewData: {
          sheikh_confidence: "certain",
          session_kind: "real",
          codebook_version: JALI_CODEBOOK_VERSION,
          teacher_alias: "teacher-01",
          device_id: "device-01",
          annotations: [],
        },
      }),
    ).rejects.toThrow(/JALI judgment/);
  });
});
