// حذف صوت التسليم بعد ثلاثين يومًا من حكم الشيخ، ويبقى الحكم (المرحلة 7، قرار عمر 2026-11-22).
// الترتيب لكل تسليم: ملف الصوت من مكان التخزين، ثم ملفات العامل المؤقتة، ثم يُفرغ audioUrl في القاعدة (server/db.ts).
// فإن فشل الإفراغ بعد الحذف، وجد السحب التالي الملف غائبًا فأكمل الإفراغ.
// ولا يُستثنى من الحذف ما له إذن: نسخته في مجلد الإذن هي التي تبقى (قرار عمر، 2026-11-22).
// والحذف الفعلي مفعّل بـAUDIO_DELETE_ENABLED (قرار عمر، 2026-11-24)، ولا يجري إلا في السحب الفعلي.
// لا يستورد server/db.ts: الاستعلامات هناك، وهي تستورد من هنا.

import fs from "fs";
import path from "path";
import { resolveLocalStoragePath } from "./storage";

// الحذف الفعلي مفعّل (قرار عمر، 2026-11-24). وإن جُعل false عُدّ ما كان سيُحذف وحده بـWOULD_DELETE_AUDIO
export const AUDIO_DELETE_ENABLED = true;
// يُحذف الصوت إذا مضى على الحكم ثلاثون يومًا (قرار عمر، 2026-11-22)
export const AUDIO_RETENTION_DAYS = 30;
// ما لم يُحكم عليه لا يُحذف. وإن زاد عمره على تسعين يومًا ذُكر في التقرير (قرار عمر، 2026-11-22)
export const UNREVIEWED_OLD_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const LOCAL_URL_PREFIX = "/local-storage/";
// معرّف التسليم في أسماء ملفات العامل: من nanoid في الأداة، أو من السحب
const SUBMISSION_UID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

export type AudioRow = {
  submissionUid: string;
  status: string;
  audioUrl: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
};

export type ConsentCheck = (submissionUid: string) => boolean;
// خانة الإذن لم تُبنَ بعد: لا إذن صالحًا لأي تسجيل
export const noConsentYet: ConsentCheck = () => false;

export type AudioPlan = { due: AudioRow[]; unreviewedOld: AudioRow[] };

// ما يُحذف صوته، وما لم يُحكم عليه وقد طال. لا تقرأ القرص ولا القاعدة
export function planAudioDeletion(rows: readonly AudioRow[], now: Date, hasValidConsent: ConsentCheck): AudioPlan {
  const due: AudioRow[] = [];
  const unreviewedOld: AudioRow[] = [];
  for (const row of rows) {
    if (row.reviewedAt === null) {
      if (now.getTime() - row.createdAt.getTime() > UNREVIEWED_OLD_DAYS * DAY_MS) unreviewedOld.push(row);
      continue;
    }
    if (row.status !== "REVIEWED" || row.audioUrl === null) continue;
    if (now.getTime() - row.reviewedAt.getTime() < AUDIO_RETENTION_DAYS * DAY_MS) continue;
    if (hasValidConsent(row.submissionUid)) continue;
    due.push(row);
  }
  return { due, unreviewedOld };
}

// ملفات العامل لتسليم (server/db.ts): المجلد المؤقت وفيه نسخة الصوت، وملف ناتج الآلة
export function workerFilesFor(aiRunsDir: string, submissionUid: string): { workDir: string; aiFile: string } {
  if (!SUBMISSION_UID_PATTERN.test(submissionUid)) throw new Error("the submission id cannot name a worker file");
  return {
    workDir: path.join(aiRunsDir, `${submissionUid}_work`),
    aiFile: path.join(aiRunsDir, `${submissionUid}_ai.json`),
  };
}

// يمسحهما إن وُجدا، ولا خطأ إن غابا
export function removeWorkerFiles(aiRunsDir: string, submissionUid: string): void {
  const { workDir, aiFile } = workerFilesFor(aiRunsDir, submissionUid);
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.rmSync(aiFile, { force: true });
}

// مسار ملف الصوت من رابطه في القاعدة. المحلي وحده، ولا يخرج من مجلد التخزين
export function storedAudioPath(storageDir: string, audioUrl: string): string {
  if (!audioUrl.startsWith(LOCAL_URL_PREFIX)) throw new Error("the audio is not in the local storage");
  return resolveLocalStoragePath(path.resolve(storageDir), audioUrl.slice(LOCAL_URL_PREFIX.length));
}

// يحذف ملف الصوت، ثم ملفات العامل. «ALREADY_GONE» إن لم يكن ملف الصوت موجودًا
export async function deleteSubmissionAudioFiles(
  storageDir: string,
  aiRunsDir: string,
  row: Pick<AudioRow, "submissionUid" | "audioUrl">,
): Promise<"DELETED" | "ALREADY_GONE"> {
  if (row.audioUrl === null) return "ALREADY_GONE";
  const file = storedAudioPath(storageDir, row.audioUrl);
  let gone = false;
  try {
    await fs.promises.unlink(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    gone = true;
  }
  removeWorkerFiles(aiRunsDir, row.submissionUid);
  return gone ? "ALREADY_GONE" : "DELETED";
}
