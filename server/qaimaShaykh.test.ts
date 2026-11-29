import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecitationSubmission } from "../drizzle/schema";
import { REVIEWED_PAGE_SIZE } from "../shared/qaimaConst";
import type { TrpcContext } from "./_core/context";

// قاعدة وهمية في الذاكرة: تنفّذ شروط الاستعلامات الخام كما كُتبت في server/db.ts، ونصّها مختبر في server/dbQaima.test.ts.
// وما فوقها حقيقي: الإجراءات وserver/qaima.ts وإخفاء رأي الآلة وبناء الإحصاء. لا اتصال بأي قاعدة
const store = vi.hoisted(() => ({ rows: [] as RecitationSubmission[] }));

vi.mock("./db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./db")>()),
  listUnreviewedRaw: async () => store.rows.filter((row) => row.status !== "REVIEWED").sort((a, b) => a.id - b.id),
  listReviewedPageRaw: async (beforeId: number | null, limit: number) => store.rows
    .filter((row) => row.status === "REVIEWED" && (beforeId === null || row.id < beforeId))
    .sort((a, b) => b.id - a.id)
    .slice(0, limit),
  countSubmissionsRaw: async () => ({
    unreviewed: store.rows.filter((row) => row.status !== "REVIEWED").length,
    reviewed: store.rows.filter((row) => row.status === "REVIEWED").length,
  }),
  listAllSubmissionsRaw: async () => [...store.rows].sort((a, b) => b.id - a.id),
}));

import { appRouter } from "./routers";

const MACHINE_OPINION = { candidate_proposal: { note: "machine opinion before the sheikh" } };

function row(id: number, reviewed: boolean): RecitationSubmission {
  return {
    id,
    submissionUid: `sub_qaima${String(id).padStart(4, "0")}`,
    studentName: "طالب الاختبار",
    surahNumber: 1,
    surahName: "سورة الاختبار",
    ayahNumber: 1,
    ayahText: "كلمة مصنوعة للاختبار",
    audioUrl: reviewed ? null : `/local-storage/qaima_${id}.webm`,
    audioDurationSeconds: 3,
    status: reviewed ? "REVIEWED" : "READY_FOR_TEACHER",
    aiStatus: "PROPOSED_PENDING_EXPERT_REVIEW",
    aiSuggestionJson: MACHINE_OPINION,
    teacherReviewJson: reviewed ? { annotations: [] } : null,
    teacherComment: null,
    createdAt: new Date(Date.UTC(2026, 9, 1) + id * 60_000),
    reviewedAt: reviewed ? new Date(Date.UTC(2026, 9, 2) + id * 60_000) : null,
  };
}

function caller() {
  const ctx = {
    user: null,
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: { clearCookie: () => {} } as TrpcContext["res"],
  } as TrpcContext;
  return appRouter.createCaller(ctx);
}

// يتبع «عرض الأقدم» حتى لا يبقى شيء، ويعيد أطوال الصفحات والمعرّفات بترتيبها
async function allReviewedPages() {
  const lengths: number[] = [];
  const ids: number[] = [];
  let cursor: number | null = null;
  for (let page = 0; page < 100; page += 1) {
    const result = await caller().submissions.listReviewed({ cursor });
    lengths.push(result.items.length);
    ids.push(...result.items.map((item) => item.id));
    if (result.nextCursor === null) return { lengths, ids };
    cursor = result.nextCursor;
  }
  throw new Error("the pages never ended");
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

beforeEach(() => {
  // الأقدم لم يُحكم عليه، ثم 120 محكومًا عليه، ثم أحدث لم يُحكم عليه
  store.rows = [row(1, false), ...range(2, 121).map((id) => row(id, true)), row(122, false)];
});

describe("the sheikh inbox", () => {
  it("shows an old unreviewed submission however many arrived after it, oldest first", async () => {
    const inbox = await caller().submissions.list();
    expect(inbox.unreviewed.map((item) => item.id)).toEqual([1, 122]);
  });

  it("still hides the machine opinion of an unreviewed submission, as before", async () => {
    const inbox = await caller().submissions.list();
    for (const item of inbox.unreviewed) {
      expect(item.aiStatus).toBe("NOT_RUN");
      expect(item.aiSuggestionJson).toBeNull();
    }
    // والمحكوم عليه يبقى رأي الآلة فيه كما هو
    const first = await caller().submissions.listReviewed({});
    expect(first.items[0].aiSuggestionJson).toEqual(MACHINE_OPINION);
  });

  it("counts the unreviewed and all the reviewed in the header", async () => {
    const inbox = await caller().submissions.list();
    expect(inbox.counts).toEqual({ unreviewed: 2, reviewed: 120 });
  });

  it("brings the rest with «show older», newest first, with no repeat and none missing", async () => {
    const { lengths, ids } = await allReviewedPages();
    expect(lengths).toEqual([REVIEWED_PAGE_SIZE, REVIEWED_PAGE_SIZE, 20]);
    expect(ids).toEqual(range(2, 121).reverse());
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("ends at the right page at the edges: exactly one page, one past it, and none", async () => {
    store.rows = range(1, REVIEWED_PAGE_SIZE).map((id) => row(id, true));
    expect((await allReviewedPages()).lengths).toEqual([REVIEWED_PAGE_SIZE]);

    store.rows = range(1, REVIEWED_PAGE_SIZE + 1).map((id) => row(id, true));
    const onePast = await allReviewedPages();
    expect(onePast.lengths).toEqual([REVIEWED_PAGE_SIZE, 1]);
    expect(onePast.ids).toEqual(range(1, REVIEWED_PAGE_SIZE + 1).reverse());

    store.rows = [];
    expect((await allReviewedPages()).lengths).toEqual([0]);
    expect((await caller().submissions.list()).counts).toEqual({ unreviewed: 0, reviewed: 0 });
  });

  it("computes the archive stats and the benchmark gate from every submission, not the newest fifty", async () => {
    const stats = await caller().submissions.reviewArchiveStats();
    expect(stats.saved_review_count).toBe(120);

    const gate = await caller().submissions.benchmarkReadiness();
    const everyReviewed = gate.reviewed_session_count
      + gate.uncertain_session_count
      + gate.dev_test_session_count
      + gate.legacy_no_session_kind_count
      + gate.codebook_version_session_count
      + gate.ayah_text_mismatch_session_count
      + gate.alignment_not_completed_session_count;
    expect(everyReviewed).toBe(120);
  });
});
