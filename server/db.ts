import { and, asc, count, eq, desc, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/mysql2";
import { InsertUser, users, recitationSubmissions, InsertRecitationSubmission } from "../drizzle/schema";
import { ENV } from './_core/env';
import { storageGetSignedUrl, storagePut } from "./storage";
import fs from "fs";
import path from "path";
import { buildReviewedArchive } from "./reviewArchive";
import { buildReviewAudit } from "./reviewAudit";
import { isHumanReviewComplete, redactAiBeforeHumanReview } from "../shared/reviewVisibility";
import { withSourceWordTexts, type WordTextAnnotation } from "../shared/reviewValidation";
import { AI_RUNS_DIR, runWorker } from "./workerInvocation";
import { removeWorkerFiles } from "./hadhfSawt";
import { STUDENT_LIST_LIMIT } from "../shared/qaimaConst";

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && process.env.DATABASE_URL) {
    try {
      _db = drizzle(process.env.DATABASE_URL);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

// drizzle بعنوان نصي يفتح مجمّع اتصالات mysql2، واتصالاته الخاملة تبقي العملية حيّة.
// فالسكربت اليدوي يغلقه بعد آخر عمل له، ليخرج. والخادم لا يستعمله
export async function closeDb(): Promise<void> {
  const db = _db;
  _db = null;
  if (!db) return;
  await new Promise<void>((resolve, reject) => db.$client.end((error) => (error ? reject(error) : resolve())));
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) return;

  const values: InsertUser = { openId: user.openId };
  const updateSet: Record<string, unknown> = {};
  const textFields = ["name", "email", "loginMethod"] as const;

  for (const field of textFields) {
    if (user[field] !== undefined) {
      const val = user[field] ?? null;
      values[field] = val;
      updateSet[field] = val;
    }
  }

  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = 'admin';
    updateSet.role = 'admin';
  }

  values.lastSignedIn = new Date();
  updateSet.lastSignedIn = new Date();

  await db.insert(users).values(values).onDuplicateKeyUpdate({ set: updateSet });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result[0];
}

export async function createRecitationSubmission(submission: InsertRecitationSubmission) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.insert(recitationSubmissions).values(submission);
  const rows = await db.select().from(recitationSubmissions).where(eq(recitationSubmissions.submissionUid, submission.submissionUid)).limit(1);
  return rows[0];
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

// صندوق الشيخ (2026-11-25): ما لم يُحكم عليه كله، وصفحات المحكوم عليه، والعددان. بدل قائمة واحدة محدودة بخمسين.
// الترتيب بالمعرّف: يزيد مع كل إدخال ولا يتكرر. وcreatedAt لا يُضبط يدويًّا في أي إدخال، فترتيب المعرّف ترتيب الوصول.
// والصفوف هنا خام: إخفاء رأي الآلة قبل الحكم في server/qaima.ts

// ما لم يُحكم عليه كله، بلا حد، من الأقدم أولًا (قرار عمر، 2026-11-25)
export function unreviewedQuery(db: Db) {
  return db.select().from(recitationSubmissions)
    .where(ne(recitationSubmissions.status, "REVIEWED"))
    .orderBy(asc(recitationSubmissions.id));
}

export async function listUnreviewedRaw() {
  const db = await getDb();
  if (!db) return [];
  return unreviewedQuery(db);
}

// صفحة من المحكوم عليه، من الأحدث (قرار عمر، 2026-11-25). beforeId معرّف آخر تسليم في الصفحة السابقة، وnull للأولى
export function reviewedPageQuery(db: Db, beforeId: number | null, limit: number) {
  const reviewed = eq(recitationSubmissions.status, "REVIEWED");
  return db.select().from(recitationSubmissions)
    .where(beforeId === null ? reviewed : and(reviewed, lt(recitationSubmissions.id, beforeId)))
    .orderBy(desc(recitationSubmissions.id))
    .limit(limit);
}

export async function listReviewedPageRaw(beforeId: number | null, limit: number) {
  const db = await getDb();
  if (!db) return [];
  return reviewedPageQuery(db, beforeId, limit);
}

// العددان في رأس القائمة: ما لم يُحكم عليه، والمحكوم عليه كله
export function unreviewedCountQuery(db: Db) {
  return db.select({ n: count() }).from(recitationSubmissions).where(ne(recitationSubmissions.status, "REVIEWED"));
}

export function reviewedCountQuery(db: Db) {
  return db.select({ n: count() }).from(recitationSubmissions).where(eq(recitationSubmissions.status, "REVIEWED"));
}

export async function countSubmissionsRaw(): Promise<{ unreviewed: number; reviewed: number }> {
  const db = await getDb();
  if (!db) return { unreviewed: 0, reviewed: 0 };
  const [unreviewed, reviewed] = await Promise.all([unreviewedCountQuery(db), reviewedCountQuery(db)]);
  return { unreviewed: Number(unreviewed[0]?.n ?? 0), reviewed: Number(reviewed[0]?.n ?? 0) };
}

// كل التسليمات بلا حد: للإحصاء والجاهزية في server/qaima.ts، وللتصدير هنا
export function allSubmissionsQuery(db: Db) {
  return db.select().from(recitationSubmissions).orderBy(desc(recitationSubmissions.id));
}

export async function listAllSubmissionsRaw() {
  const db = await getDb();
  if (!db) return [];
  return allSubmissionsQuery(db);
}

export async function listStudentSubmissions(studentName: string) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select()
    .from(recitationSubmissions)
    .where(eq(recitationSubmissions.studentName, studentName))
    .orderBy(desc(recitationSubmissions.createdAt))
    .limit(STUDENT_LIST_LIMIT);
  return rows.map(redactAiBeforeHumanReview);
}

export async function exportReviewedHumanArchive() {
  const rows = await listAllSubmissionsRaw();
  const archive = buildReviewedArchive(rows);

  if (archive.jali.length === 0) {
    return {
      ...archive,
      export_status: "BLOCKED_NO_REVIEWED_SESSIONS",
      files: [],
    };
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const [jaliArchive, khafiArchive] = await Promise.all([
    storagePut(
      `archives/reviewed/jali_${stamp}.json`,
      Buffer.from(JSON.stringify({ ...archive, khafi: undefined }, null, 2), "utf-8"),
      "application/json",
    ),
    storagePut(
      `archives/reviewed/khafi_${stamp}.json`,
      Buffer.from(JSON.stringify({ ...archive, jali: undefined }, null, 2), "utf-8"),
      "application/json",
    ),
  ]);

  return {
    ...archive,
    export_status: "EXPORTED_REVIEWED_SESSIONS_ONLY",
    files: [
      { scope: "JALI", ...jaliArchive },
      { scope: "KHAFI", ...khafiArchive },
    ],
  };
}

async function getRawRecitationSubmission(submissionUid: string) {
  const db = await getDb();
  if (!db) return undefined;
  const rows = await db.select().from(recitationSubmissions).where(eq(recitationSubmissions.submissionUid, submissionUid)).limit(1);
  return rows[0];
}

export async function getRecitationSubmission(submissionUid: string) {
  const row = await getRawRecitationSubmission(submissionUid);
  return row ? redactAiBeforeHumanReview(row) : undefined;
}

// بداية معرّف التسليم الذي يُدخله السحب: sub_ ثم وسم الطالب (server/sahb.ts)
export const RESULTS_UID_PREFIX_PATTERN = /^sub_[0-9a-f]{12}$/;

// أحكام الشيخ على تسليمات طالب، لملف نتائجه (المرحلة 6). تُختار ببداية المعرّف لا بالكنية،
// لأن الكنية تتكرر بعد الإلغاء وفي التسليم داخل الأداة. والأعمدة المسموحة وحدها: لا ناتج النموذج ولا الاسم
export async function listReviewedForResults(uidPrefix: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return reviewedForResultsQuery(db, uidPrefix);
}

// الاستعلام وحده، ليُختبر نصّه بلا اتصال
export function reviewedForResultsQuery(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, uidPrefix: string) {
  if (!RESULTS_UID_PREFIX_PATTERN.test(uidPrefix)) throw new Error("the submission id prefix does not have the expected shape");
  return db.select({
    surahNumber: recitationSubmissions.surahNumber,
    ayahNumber: recitationSubmissions.ayahNumber,
    teacherReviewJson: recitationSubmissions.teacherReviewJson,
    teacherComment: recitationSubmissions.teacherComment,
    reviewedAt: recitationSubmissions.reviewedAt,
  }).from(recitationSubmissions).where(and(
    eq(recitationSubmissions.status, "REVIEWED"),
    isNotNull(recitationSubmissions.reviewedAt),
    eq(sql`left(${recitationSubmissions.submissionUid}, ${uidPrefix.length})`, uidPrefix),
  ));
}

// صفوف حذف الصوت (المرحلة 7): ما بقي له رابط صوت، وما لم يُحكم عليه. الأعمدة اللازمة وحدها، ومن الأداتين معًا
export async function listAudioRetentionRows() {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  return audioRetentionQuery(db);
}

export function audioRetentionQuery(db: NonNullable<Awaited<ReturnType<typeof getDb>>>) {
  return db.select({
    submissionUid: recitationSubmissions.submissionUid,
    status: recitationSubmissions.status,
    audioUrl: recitationSubmissions.audioUrl,
    reviewedAt: recitationSubmissions.reviewedAt,
    createdAt: recitationSubmissions.createdAt,
  }).from(recitationSubmissions).where(or(
    isNotNull(recitationSubmissions.audioUrl),
    isNull(recitationSubmissions.reviewedAt),
  ));
}

// يُفرغ رابط الصوت بعد حذف ملفه. ولا يمسّ الحكم ولا الوسوم ولا ناتج الآلة
export async function clearAudioUrl(submissionUid: string): Promise<void> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await clearAudioUrlQuery(db, submissionUid);
}

export function clearAudioUrlQuery(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, submissionUid: string) {
  return db.update(recitationSubmissions).set({ audioUrl: null }).where(and(
    eq(recitationSubmissions.submissionUid, submissionUid),
    isNotNull(recitationSubmissions.audioUrl),
  ));
}

export async function getReviewAudit(submissionUid: string) {
  const submission = await getRawRecitationSubmission(submissionUid);
  if (!submission) return undefined;
  return buildReviewAudit({
    submissionUid: submission.submissionUid,
    aiStatus: submission.aiStatus,
    aiSuggestionJson: submission.aiSuggestionJson,
    teacherReviewJson: submission.teacherReviewJson,
  });
}

export async function updateTeacherReview(params: {
  submissionUid: string;
  teacherReviewJson: { annotations: WordTextAnnotation[] };
  teacherComment?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");

  const submission = await getRawRecitationSubmission(params.submissionUid);
  if (!submission) throw new Error("Submission not found");
  if (submission.status !== "READY_FOR_TEACHER" || submission.reviewedAt) {
    throw new Error(
      `Teacher review is final: submission ${params.submissionUid} has status ${submission.status}, expected READY_FOR_TEACHER with no prior review`,
    );
  }
  const teacherReviewJson = {
    ...params.teacherReviewJson,
    annotations: withSourceWordTexts(params.teacherReviewJson.annotations, submission.ayahText),
  };

  const [result] = await db.update(recitationSubmissions).set({
    teacherReviewJson,
    teacherComment: params.teacherComment,
    status: "REVIEWED",
    reviewedAt: new Date(),
  }).where(and(
    eq(recitationSubmissions.submissionUid, params.submissionUid),
    eq(recitationSubmissions.status, "READY_FOR_TEACHER"),
    isNull(recitationSubmissions.reviewedAt),
  ));
  if (result.affectedRows === 0) {
    throw new Error(
      `Teacher review was not saved: submission ${params.submissionUid} was reviewed by another request`,
    );
  }
  return getRecitationSubmission(params.submissionUid);
}

export async function runAiProcessingOnSubmission(submissionUid: string) {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");

  const submission = await getRawRecitationSubmission(submissionUid);
  if (!submission) throw new Error("Submission not found");
  if (!isHumanReviewComplete(submission.status)) {
    throw new Error(
      `AI processing is allowed only after teacher review: submission ${submissionUid} has status ${submission.status}, expected REVIEWED`,
    );
  }
  if (!submission.audioUrl) throw new Error("No audio URL found for submission");

  // Normalize storage key from /manus-storage/{key} or /local-storage/{key}
  const audioUrl = submission.audioUrl;
  const storagePrefix = ["/manus-storage/", "/local-storage/"].find(prefix => audioUrl.startsWith(prefix));
  const rawKey = storagePrefix ? audioUrl.slice(storagePrefix.length) : audioUrl;

  const signedAudioUrl = await storageGetSignedUrl(rawKey);
  const outDir = AI_RUNS_DIR;
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `${submissionUid}_ai.json`);
  const tempDir = path.join(outDir, `${submissionUid}_work`);

  try {
    await runWorker({
      audio: signedAudioUrl,
      surah: submission.surahNumber,
      ayah: submission.ayahNumber,
      outFile,
      tempDir,
    });
    const rawResult = fs.readFileSync(outFile, "utf-8");
    const aiJson = JSON.parse(rawResult);

    const finalAiStatus = (aiJson.ai_status === "PROPOSED_PENDING_EXPERT_REVIEW" || aiJson.ai_status === "BLOCKED_AMBIGUOUS")
      ? aiJson.ai_status
      : "ERROR";

    await db.update(recitationSubmissions).set({
      aiStatus: finalAiStatus,
      aiSuggestionJson: aiJson,
    }).where(eq(recitationSubmissions.submissionUid, submissionUid));

    return getRecitationSubmission(submissionUid);
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : String(error);
    await db.update(recitationSubmissions).set({
      aiStatus: "ERROR",
      aiSuggestionJson: { error: errMsg },
    }).where(eq(recitationSubmissions.submissionUid, submissionUid));
    return getRecitationSubmission(submissionUid);
  } finally {
    // نسخة الصوت في المجلد المؤقت، وملف الناتج وقد حُفظ في القاعدة: لا يبقيان بعد التشغيل (المرحلة 7)
    try {
      removeWorkerFiles(outDir, submissionUid);
    } catch (error) {
      console.warn("[Worker] could not remove the run files:", error instanceof Error ? error.message : String(error));
    }
  }
}
