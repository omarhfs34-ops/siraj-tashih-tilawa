import { beforeEach, describe, expect, it, vi } from "vitest";
import { getAyahText, getSurahName } from "@shared/ayahTexts";
import type { TrpcContext } from "./_core/context";

const mocks = vi.hoisted(() => ({
  createRecitationSubmission: vi.fn(async (submission: Record<string, unknown>) => submission),
  storagePut: vi.fn(async (key: string) => ({ key, url: `/local-storage/${key}` })),
}));

vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  createRecitationSubmission: mocks.createRecitationSubmission,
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

const baseInput = {
  studentName: "طالب تجريبي",
  surahNumber: 112,
  ayahNumber: 1,
  audioBase64: "AAAA",
};

beforeEach(() => {
  mocks.createRecitationSubmission.mockClear();
});

describe("submissions.create takes the surah name from ayahTexts.json", () => {
  it("ignores the surah name sent by the browser", async () => {
    await caller().submissions.create({ ...baseInput, surahName: "اسم من المتصفح" });

    const saved = mocks.createRecitationSubmission.mock.calls[0]?.[0];
    expect(saved?.surahName).toBe(getSurahName(112));
    expect(saved?.surahName).not.toBe("اسم من المتصفح");
    expect(saved?.ayahText).toBe(getAyahText(112, 1));
  });

  it("accepts a payload without a surah name", async () => {
    await caller().submissions.create(baseInput);

    const saved = mocks.createRecitationSubmission.mock.calls[0]?.[0];
    expect(saved?.surahName).toBe(getSurahName(112));
  });

  it("accepts an ayah from a Juz Amma surah added with the expansion", async () => {
    await caller().submissions.create({ ...baseInput, surahNumber: 78, ayahNumber: 1 });

    const saved = mocks.createRecitationSubmission.mock.calls[0]?.[0];
    expect(getAyahText(78, 1)).not.toBeNull();
    // مقارنة بنتيجة صح أو خطأ، فلا يُطبع نص قرآني عند الفشل
    expect(saved?.ayahText === getAyahText(78, 1)).toBe(true);
    expect(saved?.surahName === getSurahName(78)).toBe(true);
    expect(saved?.surahNumber).toBe(78);
  });
});
