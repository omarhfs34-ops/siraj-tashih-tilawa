// أمرا الشيخ للإذن (المرحلة 7)، يشغّلهما بيده، ومتغيراتهما في README.md، قسم «الأوامر»:
//   sajjil <submissionUid> <YYYY-MM-DD> <baligh|saghir>   يسجّل إذنًا مكتوبًا بالنص 1، أو إذن عمر لتسجيلاته المتعمَّدة
//   ishab <submissionUid>                                 يسحب الإذن: يُكتب withdrawnAt، وتُحذف نسخة الصوت فورًا
//   ishab --talib <معرّف الطالب>                           يسحب كل أذونات الطالب ببداية معرّفات تسليماته، دون القاعدة
// sajjil وحده يقرأ القاعدة، لرابط الصوت. ويرفض إن كان الصوت قد حُذف.
// ولا يُطبع إلا الرمز والعدد: لا كنية، ولا معرّف طالب.

import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { type IdhnAudioExtension, IDHN_UID_PATTERN } from "../shared/idhn";
import { IDHN_AUDIO_EXTENSIONS } from "../shared/idhnConst";
import { BINDING_ID_PATTERN } from "../shared/tashfirConst";
import { closeDb, getDb, getRecitationSubmission } from "./db";
import { storedAudioPath } from "./hadhfSawt";
import { RefusedError, runScript } from "./hifzKhass";
import { idhnDirFromEnv, recordIdhn, withdrawIdhn, withdrawStudentIdhn } from "./idhn";
import { studentUidPrefix } from "./sahb";

export const USAGE = [
  "usage:",
  "  npx tsx server/idhnAmr.ts sajjil <submissionUid> <YYYY-MM-DD> <baligh|saghir>",
  "  npx tsx server/idhnAmr.ts ishab <submissionUid>",
  "  npx tsx server/idhnAmr.ts ishab --talib <student id>",
  "environment variables: README.md, section «الأوامر»",
].join("\n");

export type IdhnCommand =
  | { kind: "sajjil"; submissionUid: string; grantedAt: string; minor: boolean }
  | { kind: "ishab"; submissionUid: string }
  | { kind: "ishabTalib"; studentId: string };

const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;

function checkUid(value: string): string {
  if (!IDHN_UID_PATTERN.test(value)) throw new RefusedError("the submission id does not have the expected shape");
  return value;
}

// تاريخ الإذن المكتوب: يوم حقيقي، لا بعد اليوم
function grantedAtFor(date: string, now: Date): string {
  const grantedAt = `${date}T00:00:00Z`;
  const parsed = new Date(grantedAt);
  if (!DATE_PATTERN.test(date) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new RefusedError("the consent date must be a real day, YYYY-MM-DD");
  }
  if (parsed.getTime() > now.getTime()) throw new RefusedError("the consent date is after today");
  return grantedAt;
}

export function parseIdhnCommand(args: readonly string[], now: Date): IdhnCommand {
  const [kind, ...rest] = args;
  if (kind === "sajjil" && rest.length === 3) {
    const [uid, date, owner] = rest;
    if (owner !== "baligh" && owner !== "saghir") throw new RefusedError(`the owner answer must be baligh or saghir\n${USAGE}`);
    return { kind: "sajjil", submissionUid: checkUid(uid), grantedAt: grantedAtFor(date, now), minor: owner === "saghir" };
  }
  if (kind === "ishab" && rest.length === 1 && rest[0] !== "--talib") return { kind: "ishab", submissionUid: checkUid(rest[0]) };
  if (kind === "ishab" && rest.length === 2 && rest[0] === "--talib") {
    if (!BINDING_ID_PATTERN.test(rest[1])) throw new RefusedError("the student id does not have the expected shape");
    return { kind: "ishabTalib", studentId: rest[1] };
  }
  throw new RefusedError(USAGE);
}

export type SajjilDeps = {
  idhnDir: string;
  storageDir: string;
  getSubmission: (submissionUid: string) => Promise<{ audioUrl: string | null } | undefined>;
};

// ينسخ الصوت من مكان التخزين إلى مجلد الإذن، ثم يكتب ملف الوصف. والأصل لا يُمسّ
export async function runSajjil(command: Extract<IdhnCommand, { kind: "sajjil" }>, deps: SajjilDeps) {
  const row = await deps.getSubmission(command.submissionUid);
  if (!row) throw new RefusedError("no submission with this id; nothing was written");
  if (!row.audioUrl) throw new RefusedError("the audio of this submission was already deleted; nothing was written");
  const file = storedAudioPath(deps.storageDir, row.audioUrl);
  if (!fs.existsSync(file)) throw new RefusedError("the audio file is missing from the storage; nothing was written");
  const extension = path.extname(file).slice(1);
  if (!IDHN_AUDIO_EXTENSIONS.includes(extension as IdhnAudioExtension)) throw new RefusedError("the audio file has an unknown extension");
  return recordIdhn(deps.idhnDir, {
    submissionUid: command.submissionUid,
    audioBytes: new Uint8Array(fs.readFileSync(file)),
    audioExtension: extension as IdhnAudioExtension,
    grantedAt: command.grantedAt,
    minor: command.minor,
    source: "SHEIKH_RECORDED",
  });
}

async function main(): Promise<void> {
  const now = new Date();
  const command = parseIdhnCommand(process.argv.slice(2), now);
  const idhnDir = idhnDirFromEnv();
  if (command.kind === "ishab") {
    console.log(`RESULT ${withdrawIdhn(idhnDir, command.submissionUid, now)}`);
    return;
  }
  if (command.kind === "ishabTalib") {
    const counts = withdrawStudentIdhn(idhnDir, studentUidPrefix(command.studentId), now);
    console.log(`WITHDRAWN: ${counts.WITHDRAWN}`);
    console.log(`ALREADY_WITHDRAWN: ${counts.ALREADY_WITHDRAWN}`);
    console.log("RESULT DONE");
    return;
  }
  // عنوان القاعدة من ملف الأسرار في جذر المستودع، كما يقرؤه الخادم
  dotenv.config({ quiet: true });
  const storageDir = process.env.SIRAJ_LOCAL_STORAGE_DIR;
  if (!storageDir) throw new RefusedError("SIRAJ_LOCAL_STORAGE_DIR is not set: see README.md, section «الأوامر», for npx tsx server/idhnAmr.ts");
  try {
    if (!(await getDb())) throw new RefusedError("no database: DATABASE_URL is not set");
    await runSajjil(command, { idhnDir, storageDir, getSubmission: getRecitationSubmission });
  } finally {
    await closeDb();
  }
  console.log("RESULT CONSENT_RECORDED");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runScript(main, ["IdhnError"]);
}
