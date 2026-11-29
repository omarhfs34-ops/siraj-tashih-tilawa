// ملفات الإذن على حاسوب الشيخ (المرحلة 7): نسخة الصوت وملف وصفها في مجلد الإذن خارج المستودع، لصاحبه وحده.
// الأصل في مكان التخزين يُحذف بعد ثلاثين يومًا من الحكم للجميع (server/hadhfSawt.ts). والذي يبقى هو هذه النسخة وحدها،
// حتى يُسحب الإذن، فتُحذف فورًا ويُكتب withdrawnAt (قرار عمر، 2026-11-22).
// ومسار المجلد من SIRAJ_IDHN_DIR، ووصفه في README.md، قسم «ما يلزم للتشغيل».

import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  grantedByFor,
  type IdhnAudioExtension,
  idhnAudioFileName,
  type IdhnRecord,
  type IdhnSource,
  IDHN_UID_PATTERN,
  parseIdhnRecord,
  serializeIdhnRecord,
  isoSecond,
} from "../shared/idhn";
import { IDHN_RECORD_VERSION, IDHN_SCOPE, IDHN_TEXT_VERSION } from "../shared/idhnConst";
import { assertOutsideRepo, ensureOwnerOnlyDir, OWNER_ONLY_FILE, pathExists, readOwnerOnly, RefusedError, replaceOwnerOnly } from "./hifzKhass";

// بداية معرّفات تسليمات طالب كما يبنيها السحب (studentUidPrefix في server/sahb.ts)
const STUDENT_UID_PREFIX_PATTERN = /^sub_[0-9a-f]{12}$/;

// المجلد من البيئة، خارج المستودع، لصاحبه وحده. ويُنشأ إن لم يوجد
export function idhnDirFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.SIRAJ_IDHN_DIR;
  if (!dir) throw new RefusedError("SIRAJ_IDHN_DIR is not set: see README.md, section «ما يلزم للتشغيل»");
  const resolved = path.resolve(dir);
  assertOutsideRepo(resolved);
  ensureOwnerOnlyDir(resolved);
  return resolved;
}

export function idhnRecordPath(dir: string, submissionUid: string): string {
  if (!IDHN_UID_PATTERN.test(submissionUid)) throw new RefusedError("the submission id does not have the expected shape");
  return path.join(dir, `${submissionUid}.json`);
}

// يكتب بايتات في ملف مؤقت لصاحبه وحده، ثم يضعه مكانه. ويرفض إن بقي ملف مؤقت من محاولة سابقة
function writeBytesOwnerOnly(file: string, bytes: Uint8Array): void {
  const temporary = `${file}.tmp`;
  if (pathExists(temporary)) throw new RefusedError(`${temporary} is left from an earlier attempt; nothing was written`);
  fs.writeFileSync(temporary, bytes, { flag: "wx", mode: OWNER_ONLY_FILE });
  fs.renameSync(temporary, file);
}

export type NewIdhn = {
  submissionUid: string;
  audioBytes: Uint8Array;
  audioExtension: IdhnAudioExtension;
  grantedAt: string;
  minor: boolean;
  source: IdhnSource;
};

// نسخة الصوت أولًا، ثم ملف الوصف. وملف الوصف آخر ما يُكتب، فلا يُعدّ الإذن قائمًا إلا باكتمال الاثنين
export function recordIdhn(dir: string, input: NewIdhn): IdhnRecord {
  const recordFile = idhnRecordPath(dir, input.submissionUid);
  if (pathExists(recordFile)) throw new RefusedError("a consent record for this submission already exists; nothing was written");
  if (input.audioBytes.length === 0) throw new RefusedError("the audio is empty; nothing was written");
  const audioFile = idhnAudioFileName(input.submissionUid, input.audioExtension);
  const record: IdhnRecord = {
    v: IDHN_RECORD_VERSION,
    submissionUid: input.submissionUid,
    granted: true,
    scope: IDHN_SCOPE,
    grantedAt: input.grantedAt,
    textVersion: IDHN_TEXT_VERSION,
    minor: input.minor,
    grantedBy: grantedByFor(input.minor),
    source: input.source,
    audioFile,
    audioSha256: crypto.createHash("sha256").update(input.audioBytes).digest("hex"),
    withdrawnAt: null,
  };
  // يُفحص قبل أي كتابة
  const text = serializeIdhnRecord(record);
  writeBytesOwnerOnly(path.join(dir, audioFile), input.audioBytes);
  replaceOwnerOnly(recordFile, text);
  return record;
}

export type RecordOnceOutcome = "WRITTEN" | "ALREADY_SAME";

// للسحب: إن كُتب الإذن في سحب سابق ثم فشل الإدخال، فالغلاف نفسه يعطي البصمة نفسها، فلا يُكتب من جديد.
// وإن خالفت البصمة، أو كان الإذن قد سُحب، يُرفض
export function recordIdhnOnce(dir: string, input: NewIdhn): RecordOnceOutcome {
  const recordFile = idhnRecordPath(dir, input.submissionUid);
  if (!pathExists(recordFile)) {
    recordIdhn(dir, input);
    return "WRITTEN";
  }
  const existing = parseIdhnRecord(readOwnerOnly(recordFile));
  const sha = crypto.createHash("sha256").update(input.audioBytes).digest("hex");
  if (existing.submissionUid !== input.submissionUid || existing.audioSha256 !== sha || existing.withdrawnAt !== null) {
    throw new RefusedError("a different or withdrawn consent record exists for this submission; nothing was written");
  }
  return "ALREADY_SAME";
}

export type WithdrawOutcome = "WITHDRAWN" | "ALREADY_WITHDRAWN";

// يكتب withdrawnAt أولًا، ثم يحذف نسخة الصوت. وإن بقيت النسخة من سحب سابق انقطع، حُذفت الآن
export function withdrawIdhn(dir: string, submissionUid: string, now: Date): WithdrawOutcome {
  const recordFile = idhnRecordPath(dir, submissionUid);
  if (!pathExists(recordFile)) throw new RefusedError("no consent record for this submission");
  const record = parseIdhnRecord(readOwnerOnly(recordFile));
  if (record.submissionUid !== submissionUid) throw new RefusedError("the consent record names another submission");
  const already = record.withdrawnAt !== null;
  if (!already) replaceOwnerOnly(recordFile, serializeIdhnRecord({ ...record, withdrawnAt: isoSecond(now) }));
  fs.rmSync(path.join(dir, record.audioFile), { force: true });
  return already ? "ALREADY_WITHDRAWN" : "WITHDRAWN";
}

// كل أذونات طالب ببداية معرّفات تسليماته، دون القاعدة. وتسليمات الأداة لا تبدأ بوسم الطالب، فتُسحب بمعرّفها
export function withdrawStudentIdhn(dir: string, uidPrefix: string, now: Date): Record<WithdrawOutcome, number> {
  if (!STUDENT_UID_PREFIX_PATTERN.test(uidPrefix)) throw new RefusedError("the student prefix does not have the expected shape");
  const counts: Record<WithdrawOutcome, number> = { WITHDRAWN: 0, ALREADY_WITHDRAWN: 0 };
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.startsWith(uidPrefix) || !name.endsWith(".json")) continue;
    counts[withdrawIdhn(dir, name.slice(0, -".json".length), now)] += 1;
  }
  return counts;
}
