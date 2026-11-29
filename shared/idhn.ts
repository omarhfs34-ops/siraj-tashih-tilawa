// مخطط ملف وصف الإذن (المرحلة 7): ملف JSON بجوار نسخة الصوت في مجلد الإذن خارج المستودع.
// الفحص صارم: المفاتيح بأعيانها، والقيم بأنواعها وقيمها المسموحة. ولا يستورد شيئًا من node،
// لأن السحب يبنيه من حمولة صفحة الطالب، والأمران يبنيانه بيد الشيخ.

import {
  IDHN_AUDIO_EXTENSIONS,
  IDHN_GRANTED_BY,
  IDHN_RECORD_VERSION,
  IDHN_SCOPE,
  IDHN_SOURCES,
  IDHN_TEXT_VERSION,
} from "./idhnConst";

export type IdhnSource = (typeof IDHN_SOURCES)[number];
export type IdhnGrantedBy = (typeof IDHN_GRANTED_BY)[number];
export type IdhnAudioExtension = (typeof IDHN_AUDIO_EXTENSIONS)[number];

export type IdhnRecord = {
  v: typeof IDHN_RECORD_VERSION;
  submissionUid: string;
  granted: true;
  scope: typeof IDHN_SCOPE;
  grantedAt: string;
  textVersion: typeof IDHN_TEXT_VERSION;
  minor: boolean;
  grantedBy: IdhnGrantedBy;
  source: IdhnSource;
  audioFile: string;
  audioSha256: string;
  withdrawnAt: string | null;
};

// معرّف التسليم كما في أسماء ملفات العامل (server/hadhfSawt.ts)
export const IDHN_UID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
// بالتوقيت العالمي، بالثواني
export const IDHN_TIME_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const RECORD_KEYS = [
  "audioFile",
  "audioSha256",
  "grantedAt",
  "grantedBy",
  "granted",
  "minor",
  "scope",
  "source",
  "submissionUid",
  "textVersion",
  "v",
  "withdrawnAt",
].sort();

export class IdhnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IdhnError";
  }
}

// جواب سؤال صاحب الصوت يحدد الاثنين معًا
export function grantedByFor(minor: boolean): IdhnGrantedBy {
  return minor ? "GUARDIAN" : "SELF";
}

export function isoSecond(date: Date): string {
  return `${date.toISOString().slice(0, 19)}Z`;
}

function isTime(value: unknown): value is string {
  return typeof value === "string" && IDHN_TIME_PATTERN.test(value) && isoSecond(new Date(value)) === value;
}

export function idhnAudioFileName(submissionUid: string, extension: IdhnAudioExtension): string {
  return `${submissionUid}.${extension}`;
}

// يفحص ملف الوصف ويعيده بمفاتيحه وحدها
export function checkIdhnRecord(value: unknown): IdhnRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new IdhnError("the consent record is not an object");
  const keys = Object.keys(value).sort();
  if (keys.length !== RECORD_KEYS.length || keys.some((key, i) => key !== RECORD_KEYS[i])) {
    throw new IdhnError(`the consent record must have exactly the keys ${RECORD_KEYS.join(", ")}`);
  }
  const r = value as Record<string, unknown>;
  if (r.v !== IDHN_RECORD_VERSION) throw new IdhnError("unknown consent record version");
  if (typeof r.submissionUid !== "string" || !IDHN_UID_PATTERN.test(r.submissionUid)) throw new IdhnError("bad submissionUid");
  if (r.granted !== true) throw new IdhnError("granted must be true: no record is written without consent");
  if (r.scope !== IDHN_SCOPE) throw new IdhnError(`scope must be ${IDHN_SCOPE}`);
  if (!isTime(r.grantedAt)) throw new IdhnError("bad grantedAt");
  if (r.textVersion !== IDHN_TEXT_VERSION) throw new IdhnError("unknown consent text version");
  if (typeof r.minor !== "boolean") throw new IdhnError("minor must be a boolean");
  if (r.grantedBy !== grantedByFor(r.minor)) throw new IdhnError("grantedBy does not match minor");
  if (!IDHN_SOURCES.includes(r.source as IdhnSource)) throw new IdhnError("bad source");
  const extensions = IDHN_AUDIO_EXTENSIONS.map((ext) => idhnAudioFileName(r.submissionUid as string, ext));
  if (typeof r.audioFile !== "string" || !extensions.includes(r.audioFile)) throw new IdhnError("audioFile must be the submission id and an audio extension");
  if (typeof r.audioSha256 !== "string" || !SHA256_PATTERN.test(r.audioSha256)) throw new IdhnError("bad audioSha256");
  if (r.withdrawnAt !== null && !isTime(r.withdrawnAt)) throw new IdhnError("bad withdrawnAt");
  return {
    v: IDHN_RECORD_VERSION,
    submissionUid: r.submissionUid,
    granted: true,
    scope: IDHN_SCOPE,
    grantedAt: r.grantedAt,
    textVersion: IDHN_TEXT_VERSION,
    minor: r.minor,
    grantedBy: r.grantedBy as IdhnGrantedBy,
    source: r.source as IdhnSource,
    audioFile: r.audioFile,
    audioSha256: r.audioSha256,
    withdrawnAt: r.withdrawnAt as string | null,
  };
}

export function parseIdhnRecord(text: string): IdhnRecord {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new IdhnError("the consent record is not JSON");
  }
  return checkIdhnRecord(value);
}

// يُفحص قبل الكتابة، فلا يُكتب ملف لا يُقرأ
export function serializeIdhnRecord(record: IdhnRecord): string {
  return `${JSON.stringify(checkIdhnRecord(record), null, 2)}\n`;
}
