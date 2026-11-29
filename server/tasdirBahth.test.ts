import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESEARCH_EXPORT_DISABLED_MESSAGE_AR, RESEARCH_EXPORT_ENABLED } from "@shared/tasdirBahth";
import type { TrpcContext } from "./_core/context";

// الدالة الحقيقية لا تُستدعى ولا يُكتب ملف: كلاهما مزيّف ليُعدّ ما استُدعي منه. ولا قاعدة
const mocks = vi.hoisted(() => ({
  exportReviewedHumanArchive: vi.fn(async () => ({ export_status: "EXPORTED_REVIEWED_SESSIONS_ONLY", files: [] })),
  storagePut: vi.fn(),
}));

vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  exportReviewedHumanArchive: mocks.exportReviewedHumanArchive,
}));

vi.mock("./storage", () => ({
  storageGetSignedUrl: vi.fn(),
  storagePut: mocks.storagePut,
}));

import { appRouter } from "./routers";

function caller() {
  const ctx: TrpcContext = {
    user: undefined,
    req: {} as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
  return appRouter.createCaller(ctx);
}

beforeEach(() => {
  mocks.exportReviewedHumanArchive.mockClear();
  mocks.storagePut.mockClear();
});

describe("the research export is disabled (Omar's decision, 2026-11-22)", () => {
  it("stays disabled until Omar decides otherwise (change this test with the constant)", () => {
    expect(RESEARCH_EXPORT_ENABLED).toBe(false);
  });

  it("the request answers FORBIDDEN with the message, without calling the export or writing a file", async () => {
    await expect(caller().submissions.exportReviewedArchive()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: RESEARCH_EXPORT_DISABLED_MESSAGE_AR,
    });
    expect(mocks.exportReviewedHumanArchive).not.toHaveBeenCalled();
    expect(mocks.storagePut).not.toHaveBeenCalled();
  });
});
