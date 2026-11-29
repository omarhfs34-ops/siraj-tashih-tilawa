// صندوق الشيخ وأرقامه (2026-11-25). يقرأ من server/db.ts، ويخفي رأي الآلة قبل حكم الشيخ كما كان.
// منفصل عن server/db.ts ليُختبر بقاعدة وهمية في server/qaimaShaykh.test.ts
import { buildBenchmarkReadiness } from "./benchmarkGate";
import { countSubmissionsRaw, listAllSubmissionsRaw, listReviewedPageRaw, listUnreviewedRaw } from "./db";
import { buildReviewedArchive } from "./reviewArchive";
import { redactAiBeforeHumanReview } from "../shared/reviewVisibility";
import { REVIEWED_PAGE_SIZE } from "../shared/qaimaConst";

// ما لم يُحكم عليه كله، من الأقدم، والعددان
export async function listInbox() {
  const [rows, counts] = await Promise.all([listUnreviewedRaw(), countSubmissionsRaw()]);
  return { unreviewed: rows.map(redactAiBeforeHumanReview), counts };
}

// صفحة من المحكوم عليه، من الأحدث. يُطلب تسليم زائد على الصفحة ليُعرف هل بعدها شيء.
// nextCursor معرّف آخر تسليم في الصفحة، وnull إن لم يبق شيء
export async function listReviewedPage(cursor: number | null) {
  const rows = await listReviewedPageRaw(cursor, REVIEWED_PAGE_SIZE + 1);
  const items = rows.slice(0, REVIEWED_PAGE_SIZE);
  const nextCursor = rows.length > REVIEWED_PAGE_SIZE ? items[items.length - 1].id : null;
  return { items: items.map(redactAiBeforeHumanReview), nextCursor };
}

// من كل التسليمات، لا من قائمة محدودة
export async function getReviewArchiveStats() {
  return buildReviewedArchive(await listAllSubmissionsRaw()).stats;
}

export async function getBenchmarkReadiness() {
  return buildBenchmarkReadiness(await listAllSubmissionsRaw());
}
