import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getAyahText, SURAH_LIST } from "../shared/ayahTexts";
import { buildPayload, PAYLOAD_MAGIC, PAYLOAD_PREFIX_BYTES, PAYLOAD_VERSION_NO_CONSENT, type PayloadInfo } from "../shared/hamula";
import { parseIdhnRecord } from "../shared/idhn";
import {
  ENDPOINT_PATH,
  HEADER_RESULTS,
  HEADER_SEAL,
  HEADER_STUDENT,
  HEADER_UPLOAD,
  RESULTS_FILE_BYTES,
  RESULTS_FILE_SUFFIX,
  UPLOAD_CONTENT_TYPE,
} from "../shared/istiqbalConst";
import { encodeRevokedList, parseRevokedList } from "../shared/mulghun";
import { openResults, resultsName } from "../shared/natija";
import { computeSeal, generateSecret } from "../shared/rabitKhass";
import { newUploadId } from "../shared/safhatTalib";
import { generateSheikhKeyPair, sealEnvelope } from "../shared/tashfir";
import { REPO_ROOT } from "./hifzKhass";
import { createReceiver, defaultRevokedFile, listenLocal, LISTEN_HOST } from "./istiqbalTajribi";
import { addStudent, emptyRoster, revokeStudent, type Roster } from "./talaba";

// القاعدة وهمية: لا تُستورد server/db.ts الحقيقية أصلًا، فلا اتصال بقاعدة
const db = vi.hoisted(() => ({
  ready: true,
  probeFails: false,
  failCreate: false,
  creates: 0,
  closes: 0,
  resultsFail: false,
  audioListFail: false,
  clearFails: 0,
  rows: new Map<string, Record<string, unknown>>(),
}));

vi.mock("./db", () => ({
  getDb: vi.fn(async () => (db.ready ? {} : null)),
  getRecitationSubmission: vi.fn(async (uid: string) => {
    if (db.probeFails) throw new Error("database down (test)");
    return db.rows.get(uid);
  }),
  createRecitationSubmission: vi.fn(async (row: Record<string, unknown>) => {
    db.creates += 1;
    if (db.failCreate) throw new Error("insert failed (test)");
    db.rows.set(String(row.submissionUid), row);
    return row;
  }),
  closeDb: vi.fn(async () => {
    db.closes += 1;
  }),
  // كما في server/db.ts: المحكوم عليه ببداية المعرّف، بالأعمدة المسموحة وحدها
  listReviewedForResults: vi.fn(async (prefix: string) => {
    if (db.resultsFail) throw new Error("database down (test)");
    return Array.from(db.rows.entries())
      .filter(([uid, row]) => uid.startsWith(prefix) && row.status === "REVIEWED" && row.reviewedAt instanceof Date)
      .map(([, row]) => ({
        surahNumber: row.surahNumber,
        ayahNumber: row.ayahNumber,
        teacherReviewJson: row.teacherReviewJson,
        teacherComment: row.teacherComment ?? null,
        reviewedAt: row.reviewedAt,
      }));
  }),
  // كما في server/db.ts: ما بقي له رابط صوت، وما لم يُحكم عليه، بالأعمدة اللازمة وحدها
  listAudioRetentionRows: vi.fn(async () => {
    if (db.audioListFail) throw new Error("database down (test)");
    return Array.from(db.rows.values())
      .filter((row) => (row.audioUrl ?? null) !== null || !(row.reviewedAt instanceof Date))
      .map((row) => ({
        submissionUid: String(row.submissionUid),
        status: String(row.status),
        audioUrl: (row.audioUrl as string | undefined) ?? null,
        reviewedAt: row.reviewedAt instanceof Date ? row.reviewedAt : null,
        createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(),
      }));
  }),
  clearAudioUrl: vi.fn(async (uid: string) => {
    if (db.clearFails > 0) {
      db.clearFails -= 1;
      throw new Error("update failed (test)");
    }
    const row = db.rows.get(uid);
    if (row) row.audioUrl = null;
  }),
}));

import { workerFilesFor } from "./hadhfSawt";
import {
  ALL_AUDIO_CODES,
  ALL_CODES,
  audioContentTypeFor,
  checkReceiverUrl,
  ALL_RESULTS_CODES,
  formatReport,
  legacySubmissionUidFor,
  PRIVATE_KEY_FILE_NAME,
  pull,
  pullAndClose,
  type PullOptions,
  type PullReport,
  studentUidPrefix,
  submissionUidFor,
} from "./sahb";

// المفاتيح والأسرار في الذاكرة وحدها. وما يُكتب على القرص في مجلد مؤقت يُمسح بعد كل اختبار
const sealSecret = generateSecret();
const sheikhSecret = generateSecret();
const STUDENT_A = "t_sahbA";
const STUDENT_REVOKED = "t_sahbR";
const STUDENT_UNKNOWN = "t_sahbX";
const KUNYA_A = "أبو التجربة";
const KUNYA_REVOKED = "أبو الإلغاء";
const seals: Record<string, string> = {};
let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;
let roster: Roster;

let tmpDir: string;
let dataDir: string;
let storageDir: string;
let server: http.Server;
let base: string;
let failUnlinks: number;

beforeAll(async () => {
  for (const id of [STUDENT_A, STUDENT_REVOKED, STUDENT_UNKNOWN]) seals[id] = await computeSeal(sealSecret, id);
  keys = await generateSheikhKeyPair();
  otherKeys = await generateSheikhKeyPair();
  let next = addStudent(emptyRoster(), { id: STUDENT_A, kunya: KUNYA_A, resultsSecret: generateSecret() });
  next = addStudent(next, { id: STUDENT_REVOKED, kunya: KUNYA_REVOKED, resultsSecret: generateSecret() });
  // ملغى في قائمة الشيخ المحلية بعد أن رفع: المستقبِل قبل رفعه
  roster = revokeStudent(next, STUDENT_REVOKED);
}, 120_000);

beforeEach(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-sahb-"));
  dataDir = path.join(tmpDir, "istiqbal");
  storageDir = path.join(tmpDir, "storage");
  process.env.SIRAJ_LOCAL_STORAGE_DIR = storageDir;
  db.ready = true;
  db.probeFails = false;
  db.failCreate = false;
  db.creates = 0;
  db.closes = 0;
  db.resultsFail = false;
  db.audioListFail = false;
  db.clearFails = 0;
  db.rows.clear();
  failUnlinks = 0;
  // قائمة ملغَين فارغة، كما لو رفعها سحب سابق: الطالب الملغى محليًّا يرفع قبل أن يصل إلغاؤه إلى المستقبِل
  fs.writeFileSync(defaultRevokedFile(dataDir), encodeRevokedList({ ids: [], resultsNames: [] }));
  server = createReceiver({
    dataDir,
    sealSecret,
    sheikhSecret,
    fileOps: {
      unlink: (file) => {
        if (failUnlinks > 0) {
          failUnlinks -= 1;
          throw new Error("unlink failed (test)");
        }
        fs.unlinkSync(file);
      },
    },
  });
  const port = await listenLocal(server, 0);
  base = `http://${LISTEN_HOST}:${port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  delete process.env.SIRAJ_LOCAL_STORAGE_DIR;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const info = (over: Partial<PayloadInfo> = {}): PayloadInfo => ({
  surah: 112,
  fromAyah: 1,
  toAyah: 1,
  mimeType: "audio/webm;codecs=opus",
  recordedAt: "2026-11-17T10:11:12Z",
  consent: { textVersion: 1, granted: false, minor: false },
  ...over,
});

const randomAudio = () => globalThis.crypto.getRandomValues(new Uint8Array(2048));

type UploadOptions = { key?: CryptoKey; sealedUploadId?: string; tamper?: boolean };

// يرفع كما ترفع صفحة الطالب: الغلاف بمعرّفَي الطالب والرفع، والرؤوس الأربعة
async function upload(studentId: string, payload: Uint8Array, options: UploadOptions = {}): Promise<string> {
  const uploadId = newUploadId();
  const envelope = await sealEnvelope(payload, options.key ?? keys.publicKey, { studentId, uploadId: options.sealedUploadId ?? uploadId });
  if (options.tamper) envelope[envelope.length - 1] ^= 1;
  const response = await fetch(`${base}${ENDPOINT_PATH}?action=upload`, {
    method: "POST",
    headers: { [HEADER_STUDENT]: studentId, [HEADER_SEAL]: seals[studentId], [HEADER_UPLOAD]: uploadId, "Content-Type": UPLOAD_CONTENT_TYPE },
    body: envelope,
  });
  expect(response.status).toBe(200);
  return uploadId;
}

function options(over: Partial<PullOptions> = {}): PullOptions {
  return { receiverUrl: `${base}${ENDPOINT_PATH}`, sheikhSecret, privateKey: keys.privateKey, roster, surahs: SURAH_LIST, dryRun: false, ...over };
}

function pending(): number {
  return fs.readdirSync(dataDir).filter((file) => file.endsWith(".srje")).length;
}

function storedAudioFiles(): string[] {
  const dir = path.join(storageDir, "recitations");
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((file) => path.join(dir, file)) : [];
}

function nonZero(report: PullReport): Record<string, number> {
  return Object.fromEntries(Object.entries(report.counts).filter(([, n]) => n > 0));
}

async function pullError(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe("a clean envelope", () => {
  it("is inserted once as a new submission waiting for the sheikh, under the kunya, then deleted from the receiver", async () => {
    const audio = randomAudio();
    const uploadId = await upload(STUDENT_A, buildPayload(info(), audio));
    const report = await pull(options());
    expect(nonZero(report)).toEqual({ INSERTED: 1 });
    expect(pending()).toBe(0);
    expect(db.creates).toBe(1);

    const row = db.rows.get(submissionUidFor(STUDENT_A, uploadId));
    expect(row).toBeDefined();
    expect(row?.studentName).toBe(KUNYA_A);
    expect(row?.surahNumber).toBe(112);
    expect(row?.ayahNumber).toBe(1);
    expect(row?.status).toBe("READY_FOR_TEACHER");
    expect(row?.aiStatus).toBe("NOT_RUN");
    expect(row?.aiSuggestionJson).toBeNull();
    // مقارنة بنتيجة صح أو خطأ، فلا يُطبع نص قرآني عند الفشل
    expect(row?.ayahText === getAyahText(112, 1)).toBe(true);
    expect(String(row?.audioUrl).startsWith("/local-storage/recitations/")).toBe(true);

    // الصوت المفكوك في مكان التخزين وحده، كما سجّله المتصفح
    const files = storedAudioFiles();
    expect(files).toHaveLength(1);
    expect(files[0].endsWith(".webm")).toBe(true);
    expect(fs.readFileSync(files[0]).equals(Buffer.from(audio))).toBe(true);
  });
});

describe("a revoked student", () => {
  it("is not inserted, and the envelope is deleted from the receiver", async () => {
    await upload(STUDENT_REVOKED, buildPayload(info(), randomAudio()));
    const report = await pull(options());
    expect(nonZero(report)).toEqual({ REVOKED_DELETED: 1 });
    expect(db.creates).toBe(0);
    expect(pending()).toBe(0);
    expect(storedAudioFiles()).toHaveLength(0);
  });
});

describe("what fails to open or to pass the checks", () => {
  it("is neither inserted nor deleted, and each is reported by its reason", async () => {
    const fatiha = SURAH_LIST.find((surah) => surah.id === 1)!;
    await upload(STUDENT_A, buildPayload(info(), randomAudio()), { key: otherKeys.publicKey });
    await upload(STUDENT_A, buildPayload(info(), randomAudio()), { tamper: true });
    await upload(STUDENT_A, buildPayload(info(), randomAudio()), { sealedUploadId: newUploadId() });
    await upload(STUDENT_A, new TextEncoder().encode("not a payload"));
    await upload(STUDENT_UNKNOWN, buildPayload(info(), randomAudio()));
    await upload(STUDENT_A, buildPayload(info({ surah: 2 }), randomAudio()));
    await upload(STUDENT_A, buildPayload(info({ surah: 1, fromAyah: fatiha.ayahs + 1, toAyah: fatiha.ayahs + 1 }), randomAudio()));
    await upload(STUDENT_A, buildPayload(info({ fromAyah: 1, toAyah: 2 }), randomAudio()));
    await upload(STUDENT_A, buildPayload(info({ mimeType: "audio/mpeg" }), randomAudio()));
    await upload(STUDENT_A, buildPayload(info(), new Uint8Array(0)));
    const uploaded = pending();

    const report = await pull(options());
    expect(nonZero(report)).toEqual({
      ENVELOPE_DECRYPT_FAILED: 3,
      PAYLOAD_BAD_MAGIC: 1,
      UNKNOWN_STUDENT: 1,
      BAD_SURAH: 1,
      BAD_AYAH: 1,
      RANGE_NOT_SUPPORTED: 1,
      UNSUPPORTED_AUDIO_TYPE: 1,
      EMPTY_AUDIO: 1,
    });
    expect(report.total).toBe(uploaded);
    expect(pending()).toBe(uploaded);
    expect(db.creates).toBe(0);
    expect(storedAudioFiles()).toHaveLength(0);
  });
});

describe("failures between inserting and deleting", () => {
  it("a failed delete after insertion is not inserted again next time, and is deleted then", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    failUnlinks = 1;
    expect(nonZero(await pull(options()))).toEqual({ INSERTED_NOT_DELETED: 1 });
    expect(pending()).toBe(1);

    expect(nonZero(await pull(options()))).toEqual({ DUPLICATE_DELETED: 1 });
    expect(pending()).toBe(0);
    expect(db.creates).toBe(1);
    expect(storedAudioFiles()).toHaveLength(1);
  });

  it("a failed record leaves no audio behind, and keeps the envelope on the receiver", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    db.failCreate = true;
    expect(nonZero(await pull(options()))).toEqual({ INSERT_FAILED: 1 });
    expect(db.creates).toBe(1);
    expect(storedAudioFiles()).toHaveLength(0);
    expect(pending()).toBe(1);
  });
});

describe("before any request", () => {
  it("no database, or a database that does not answer, stops the pull before the receiver is asked", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    const calls: string[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      calls.push(url);
      return fetch(url, init);
    };
    db.ready = false;
    expect(await pullError(pull(options({ fetchFn })))).toBe("NO_DATABASE");
    db.ready = true;
    db.probeFails = true;
    expect(await pullError(pull(options({ fetchFn })))).toBe("NO_DATABASE");
    expect(calls).toHaveLength(0);
    expect(pending()).toBe(1);
  });

  // كان الأمر يطبع آخر سطر ثم يبقى معلّقًا، لأن مجمّع اتصالات القاعدة لا يُغلق
  it("the command's pull closes the database once, after a pull that worked and after one that failed", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    const report = await pullAndClose(options());
    expect(report.counts.INSERTED).toBe(1);
    expect(db.closes).toBe(1);
    db.ready = false;
    expect(await pullError(pullAndClose(options()))).toBe("NO_DATABASE");
    expect(db.closes).toBe(2);
  });

  it("a wrong sheikh secret is refused at the list: nothing fetched, no results file, and the report says so", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    const report = await pull(options({ sheikhSecret: generateSecret() }));
    expect(report.receiverUnreachable).toBe(true);
    expect(report.total).toBe(0);
    expect(nonZero(report)).toEqual({});
    expect(Object.values(report.results).every((n) => n === 0)).toBe(true);
    expect(pending()).toBe(1);
    expect(resultsFiles()).toEqual([]);
    const lines = formatReport(report, false);
    expect(lines).toContain("RECEIVER: LIST_FAILED (unreachable, or it refused the request), nothing fetched, results files not updated");
    expect(lines[lines.length - 1]).toBe("RESULT: RECEIVER UNREACHABLE");
  });

  it("the receiver address is https, or http on 127.0.0.1 only, and ends with the receiver file", () => {
    expect(checkReceiverUrl("http://127.0.0.1:3900/istiqbal.php")).toBe("http://127.0.0.1:3900/istiqbal.php");
    expect(checkReceiverUrl("https://example.org/istiqbal.php")).toBe("https://example.org/istiqbal.php");
    for (const bad of [
      "not a url",
      "http://example.org/istiqbal.php",
      "http://localhost:3900/istiqbal.php",
      "https://example.org/other.php",
      "https://user:pw@example.org/istiqbal.php",
      "https://example.org/istiqbal.php?action=list",
      "https://example.org/istiqbal.php#x",
      "ftp://example.org/istiqbal.php",
    ]) {
      expect(() => checkReceiverUrl(bad), bad).toThrow("BAD_RECEIVER_URL");
    }
  });
});

describe("the dry run", () => {
  it("opens and checks, but inserts nothing and deletes nothing", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    await upload(STUDENT_REVOKED, buildPayload(info(), randomAudio()));
    const report = await pull(options({ dryRun: true }));
    expect(nonZero(report)).toEqual({ WOULD_INSERT: 1, WOULD_DELETE_REVOKED: 1 });
    expect(db.creates).toBe(0);
    expect(pending()).toBe(2);
    expect(storedAudioFiles()).toHaveLength(0);
  });
});

describe("what is printed", () => {
  it("names and codes only: no secret, no key, no kunya, no student id, no upload id", async () => {
    const uploads = [
      await upload(STUDENT_A, buildPayload(info(), randomAudio())),
      await upload(STUDENT_REVOKED, buildPayload(info(), randomAudio())),
      await upload(STUDENT_A, buildPayload(info({ surah: 2 }), randomAudio())),
    ];
    const report = await pull(options());
    const text = formatReport(report, false).join("\n");
    for (const secret of [sheikhSecret, sealSecret, KUNYA_A, KUNYA_REVOKED, STUDENT_A, STUDENT_REVOKED, ...uploads, ...Object.values(seals)]) {
      expect(text.includes(secret)).toBe(false);
    }
    expect(text.includes("PRIVATE KEY")).toBe(false);
    expect(text).toMatch(/^MODE: live$/m);
    expect(text).toMatch(/^COUNT INSERTED: 1$/m);
    expect(text).toMatch(/^TOTAL: 3$/m);
    expect(text).toMatch(/^RESULT: SOME ENVELOPES REMAIN ON THE RECEIVER$/m);
    for (const item of report.items) expect(item.name).toMatch(/^[0-9a-f]{32}$/);
  });
});

describe("helpers", () => {
  it("the submission id depends on the student and the upload, starts with the student's tag, and fits the column", () => {
    const a = submissionUidFor(STUDENT_A, "u1");
    expect(a).toBe(submissionUidFor(STUDENT_A, "u1"));
    expect(a).not.toBe(submissionUidFor(STUDENT_A, "u2"));
    expect(a).not.toBe(submissionUidFor(STUDENT_REVOKED, "u1"));
    expect(a).toMatch(/^sub_[0-9a-f]{32}$/);
    expect(a.length).toBeLessThanOrEqual(64);
    expect(studentUidPrefix(STUDENT_A)).toMatch(/^sub_[0-9a-f]{12}$/);
    expect(a.startsWith(studentUidPrefix(STUDENT_A))).toBe(true);
    expect(submissionUidFor(STUDENT_A, "u2").startsWith(studentUidPrefix(STUDENT_A))).toBe(true);
    expect(studentUidPrefix(STUDENT_REVOKED)).not.toBe(studentUidPrefix(STUDENT_A));
    expect(legacySubmissionUidFor(STUDENT_A, "u1")).toMatch(/^sub_[0-9a-f]{32}$/);
    expect(legacySubmissionUidFor(STUDENT_A, "u1")).not.toBe(a);
  });

  it("an envelope inserted before stage 6, under the old id and not deleted, is not inserted again", async () => {
    const uploadId = await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    db.rows.set(legacySubmissionUidFor(STUDENT_A, uploadId), { submissionUid: legacySubmissionUidFor(STUDENT_A, uploadId) });
    expect(nonZero(await pull(options()))).toEqual({ DUPLICATE_DELETED: 1 });
    expect(db.creates).toBe(0);
    expect(pending()).toBe(0);
  });

  it("the audio type is judged by the part before the semicolon", () => {
    const accepted: [string, string][] = [
      ["audio/webm;codecs=opus", "audio/webm"],
      ["audio/webm", "audio/webm"],
      ["audio/ogg;codecs=opus", "audio/ogg"],
      ["audio/mp4", "audio/mp4"],
      ["audio/mp4;codecs=mp4a.40.2", "audio/mp4"],
    ];
    for (const [mime, type] of accepted) expect(audioContentTypeFor(mime), mime).toBe(type);
    for (const mime of ["audio/mpeg", "audio/wav", "audio/aac", "audio/x-m4a", "audio/webmx"]) {
      expect(audioContentTypeFor(mime), mime).toBeNull();
    }
  });

  it("the private key file name is the one the key generation script writes", () => {
    const source = fs.readFileSync(path.join(REPO_ROOT, "server", "sheikhKeygen.ts"), "utf8");
    expect(source.includes(`"${PRIVATE_KEY_FILE_NAME}"`)).toBe(true);
  });

  it("every code has a count, and the counts are all zero for an empty receiver", async () => {
    const report = await pull(options());
    expect(Object.keys(report.counts).sort()).toEqual([...ALL_CODES].sort());
    expect(Object.keys(report.results).sort()).toEqual([...ALL_RESULTS_CODES].sort());
    expect(nonZero(report)).toEqual({});
    expect(formatReport(report, true)).toContain("RESULT: DONE");
  });
});

// ملفات النتائج (المرحلة 6)
const secretOf = (r: Roster, id: string) => r.students.find((s) => s.id === id)!.resultsSecret;
const resultsDirOf = () => `${dataDir}_natija`;
const resultsFiles = () => (fs.existsSync(resultsDirOf()) ? fs.readdirSync(resultsDirOf()) : []);
const nonZeroResults = (report: PullReport) => Object.fromEntries(Object.entries(report.results).filter(([, n]) => n > 0));

async function getResults(secret: string): Promise<{ status: number; bytes: Uint8Array }> {
  const response = await fetch(`${base}${ENDPOINT_PATH}?action=results_get`, { headers: { [HEADER_RESULTS]: await resultsName(secret) } });
  return { status: response.status, bytes: new Uint8Array(await response.arrayBuffer()) };
}

// كما يحكم الشيخ في الأداة: الحالة والحكم والملاحظة والتاريخ
function review(uid: string, over: Record<string, unknown> = {}): void {
  const row = db.rows.get(uid);
  expect(row, uid).toBeDefined();
  Object.assign(row!, {
    status: "REVIEWED",
    reviewedAt: new Date(Date.UTC(2026, 10, 18, 8, 0, 0)),
    teacherComment: "أحسنت، وانتبه للمد",
    teacherReviewJson: {
      session_kind: "real",
      sheikh_confidence: "certain",
      teacher_alias: "alias_of_sheikh",
      device_id: "device_of_sheikh",
      annotations: [{ word_index: 0, word_text: "w0", annotation_unit: "WORD", error_code: "jali_chg_haraka", error_label_ar: "تغيير — حركة", scope: "JALI", jali_degree: "radd" }],
    },
    aiSuggestionJson: { from_the_model: true },
    ...over,
  });
}

describe("results files", () => {
  it("after the sheikh reviews, the next pull puts the student's file, which opens with the secret in the link to his verdict alone", async () => {
    const uploadId = await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    const first = await pull(options());
    expect(nonZeroResults(first)).toEqual({ RESULTS_PUT: 1, RESULTS_ABSENT: 1 });
    expect((await openResults((await getResults(secretOf(roster, STUDENT_A))).bytes, secretOf(roster, STUDENT_A))).items).toEqual([]);

    review(submissionUidFor(STUDENT_A, uploadId));
    const second = await pull(options({ now: () => new Date(Date.UTC(2026, 10, 19, 6, 0, 0)) }));
    expect(nonZeroResults(second)).toEqual({ RESULTS_PUT: 1, RESULTS_ABSENT: 1 });
    const file = await getResults(secretOf(roster, STUDENT_A));
    expect(file.status).toBe(200);
    expect(file.bytes.length).toBe(RESULTS_FILE_BYTES);
    const content = await openResults(file.bytes, secretOf(roster, STUDENT_A));
    expect(content.builtAt).toBe("2026-11-19T06:00:00Z");
    expect(content.items).toEqual([
      {
        surah: 112,
        ayah: 1,
        reviewedAt: "2026-11-18",
        note: "أحسنت، وانتبه للمد",
        noteCut: false,
        marks: [{ scope: "JALI", code: "jali_chg_haraka", label: "تغيير — حركة", degree: "radd", word: 0, wordText: "w0" }],
      },
    ]);
    const text = JSON.stringify(content);
    for (const absent of [KUNYA_A, STUDENT_A, uploadId, "from_the_model", "alias_of_sheikh", "device_of_sheikh", "certain"]) {
      expect(text.includes(absent), absent).toBe(false);
    }
    // على الموقع ملف واحد للطالب غير الملغى، باسمه المشتق، ولا يُفك بسرّ غيره
    expect(resultsFiles()).toEqual([`${await resultsName(secretOf(roster, STUDENT_A))}${RESULTS_FILE_SUFFIX}`]);
    await expect(openResults(file.bytes, secretOf(roster, STUDENT_REVOKED))).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
  });

  it("a test-marked review, an unreviewed submission and an in-tool submission under the same kunya stay out", async () => {
    const reviewed = await upload(STUDENT_A, buildPayload(info({ surah: 113 }), randomAudio()));
    const marked = await upload(STUDENT_A, buildPayload(info({ surah: 114 }), randomAudio()));
    await upload(STUDENT_A, buildPayload(info({ surah: 1 }), randomAudio()));
    await pull(options());
    review(submissionUidFor(STUDENT_A, reviewed));
    review(submissionUidFor(STUDENT_A, marked), { teacherReviewJson: { session_kind: "dev_test", annotations: [] } });
    db.rows.set("sub_abcdefghij", { submissionUid: "sub_abcdefghij", studentName: KUNYA_A, surahNumber: 2, ayahNumber: 1 });
    review("sub_abcdefghij");
    await pull(options());
    const content = await openResults((await getResults(secretOf(roster, STUDENT_A))).bytes, secretOf(roster, STUDENT_A));
    expect(content.items.map((item) => item.surah)).toEqual([113]);
  });

  it("a new student who takes a revoked student's kunya does not see the revoked student's verdicts", async () => {
    let fresh = addStudent(emptyRoster(), { id: STUDENT_REVOKED, kunya: KUNYA_REVOKED, resultsSecret: generateSecret() });
    const oldUpload = await upload(STUDENT_REVOKED, buildPayload(info(), randomAudio()));
    await pull(options({ roster: fresh }));
    review(submissionUidFor(STUDENT_REVOKED, oldUpload));
    fresh = revokeStudent(fresh, STUDENT_REVOKED);
    fresh = addStudent(fresh, { id: STUDENT_A, kunya: KUNYA_REVOKED, resultsSecret: generateSecret() });
    await pull(options({ roster: fresh }));
    const content = await openResults((await getResults(secretOf(fresh, STUDENT_A))).bytes, secretOf(fresh, STUDENT_A));
    expect(content.items).toEqual([]);
  });

  it("a revoked student's file is deleted from the receiver", async () => {
    const before = addStudent(emptyRoster(), { id: STUDENT_REVOKED, kunya: KUNYA_REVOKED, resultsSecret: generateSecret() });
    expect(nonZeroResults(await pull(options({ roster: before })))).toEqual({ RESULTS_PUT: 1 });
    expect(resultsFiles()).toHaveLength(1);
    const after = revokeStudent(before, STUDENT_REVOKED);
    expect(nonZeroResults(await pull(options({ roster: after })))).toEqual({ RESULTS_DELETED: 1 });
    expect(resultsFiles()).toEqual([]);
    // ومع مسح الملف، قائمة الملغَين على المستقبِل ترفض القراءة باسمه (المرحلة 8)
    const refused = await getResults(secretOf(after, STUDENT_REVOKED));
    expect(refused.status).toBe(403);
    expect(JSON.parse(Buffer.from(refused.bytes).toString("utf8"))).toEqual({ ok: false, error: "REVOKED" });
  });

  it("the dry run builds but puts and deletes nothing", async () => {
    const report = await pull(options({ dryRun: true }));
    expect(nonZeroResults(report)).toEqual({ WOULD_PUT_RESULTS: 1, WOULD_DELETE_RESULTS: 1 });
    expect(resultsFiles()).toEqual([]);
    expect(formatReport(report, true)).toContain("RESULT: DONE");
  });

  it("a database failure leaves that file as it was, and says so", async () => {
    db.resultsFail = true;
    const report = await pull(options());
    expect(nonZeroResults(report)).toEqual({ RESULTS_DB_FAILED: 1, RESULTS_ABSENT: 1 });
    expect(resultsFiles()).toEqual([]);
    const lines = formatReport(report, false);
    expect(lines).toContain("RESULTS RESULTS_DB_FAILED: 1");
    expect(lines[lines.length - 1]).toBe("RESULT: SOME RESULTS FILES WERE NOT UPDATED");
  });

  it("what is printed about results names no file, secret or kunya", async () => {
    const report = await pull(options());
    const text = formatReport(report, false).join("\n");
    for (const student of roster.students) {
      expect(text.includes(student.resultsSecret)).toBe(false);
      expect(text.includes(await resultsName(student.resultsSecret))).toBe(false);
      expect(text.includes(student.kunya)).toBe(false);
    }
    expect(text).toMatch(/^RESULTS RESULTS_PUT: 1$/m);
  });
});

// صوت التسليمات (المرحلة 7). الملفات في مجلد الاختبار المؤقت، والقاعدة وهمية
const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEWED_AT = new Date(Date.UTC(2026, 10, 18, 8, 0, 0));
const afterDays = (days: number) => () => new Date(REVIEWED_AT.getTime() + days * DAY_MS);
const nonZeroAudio = (report: PullReport) => Object.fromEntries(Object.entries(report.audio).filter(([, n]) => n > 0));

async function reviewedWithAudio(): Promise<{ uid: string; file: string }> {
  const uploadId = await upload(STUDENT_A, buildPayload(info(), randomAudio()));
  await pull(options());
  const uid = submissionUidFor(STUDENT_A, uploadId);
  review(uid, { reviewedAt: REVIEWED_AT });
  const files = storedAudioFiles();
  expect(files).toHaveLength(1);
  return { uid, file: files[0] };
}

describe("deleting audio thirty days after the review", () => {
  it("the dry run counts what is due, and deletes nothing", async () => {
    const { uid, file } = await reviewedWithAudio();
    const report = await pull(options({ dryRun: true, now: afterDays(30), audioDeleteEnabled: true }));
    expect(nonZeroAudio(report)).toEqual({ WOULD_DELETE_AUDIO: 1 });
    expect(fs.existsSync(file)).toBe(true);
    expect(db.rows.get(uid)!.audioUrl).not.toBeNull();
    expect(formatReport(report, true)).toContain("AUDIO WOULD_DELETE_AUDIO: 1");
  });

  it("a live pull deletes nothing while AUDIO_DELETE_ENABLED is false, and says so", async () => {
    const { uid, file } = await reviewedWithAudio();
    const report = await pull(options({ now: afterDays(30), audioDeleteEnabled: false }));
    expect(report.audioDeleteEnabled).toBe(false);
    expect(nonZeroAudio(report)).toEqual({ WOULD_DELETE_AUDIO: 1 });
    expect(fs.existsSync(file)).toBe(true);
    expect(db.rows.get(uid)!.audioUrl).not.toBeNull();
    const lines = formatReport(report, false);
    expect(lines).toContain("AUDIO: actual deletion is disabled (AUDIO_DELETE_ENABLED = false), due audio is only counted");
    expect(lines[lines.length - 1]).toBe("RESULT: DONE");
  });

  it("enabled (in this test only): the audio, the worker's files and the url go, and the verdict and its results file stay", async () => {
    const { uid, file } = await reviewedWithAudio();
    const aiRunsDir = path.join(tmpDir, "ai_runs");
    const worker = workerFilesFor(aiRunsDir, uid);
    fs.mkdirSync(worker.workDir, { recursive: true });
    fs.writeFileSync(path.join(worker.workDir, "input_audio.download"), "audio copy (test)");
    fs.writeFileSync(worker.aiFile, "{}");
    const before = { ...db.rows.get(uid)! };

    const report = await pull(options({ now: afterDays(30), audioDeleteEnabled: true, aiRunsDir }));
    expect(nonZeroAudio(report)).toEqual({ AUDIO_DELETED: 1 });
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(worker.workDir)).toBe(false);
    expect(fs.existsSync(worker.aiFile)).toBe(false);
    const after = db.rows.get(uid)!;
    expect(after.audioUrl).toBeNull();
    for (const key of ["status", "reviewedAt", "teacherReviewJson", "teacherComment", "aiSuggestionJson", "audioDurationSeconds"]) {
      expect(after[key], key).toEqual(before[key]);
    }
    const content = await openResults((await getResults(secretOf(roster, STUDENT_A))).bytes, secretOf(roster, STUDENT_A));
    expect(content.items).toHaveLength(1);
    expect(nonZeroAudio(await pull(options({ now: afterDays(31), audioDeleteEnabled: true, aiRunsDir })))).toEqual({});
  });

  it("a moment short of thirty days: nothing is due", async () => {
    const { file } = await reviewedWithAudio();
    const now = () => new Date(REVIEWED_AT.getTime() + 30 * DAY_MS - 1);
    expect(nonZeroAudio(await pull(options({ now, audioDeleteEnabled: true })))).toEqual({});
    expect(fs.existsSync(file)).toBe(true);
  });

  it("a failed update after the file is deleted is said, and the next pull clears the url as already gone", async () => {
    const { uid, file } = await reviewedWithAudio();
    db.clearFails = 1;
    const first = await pull(options({ now: afterDays(30), audioDeleteEnabled: true }));
    expect(nonZeroAudio(first)).toEqual({ AUDIO_DB_FAILED: 1 });
    expect(fs.existsSync(file)).toBe(false);
    expect(db.rows.get(uid)!.audioUrl).not.toBeNull();
    const lines = formatReport(first, false);
    expect(lines[lines.length - 1]).toBe("RESULT: SOME AUDIO WAS NOT DELETED");
    const second = await pull(options({ now: afterDays(30), audioDeleteEnabled: true }));
    expect(nonZeroAudio(second)).toEqual({ AUDIO_ALREADY_GONE: 1 });
    expect(db.rows.get(uid)!.audioUrl).toBeNull();
  });

  it("a valid consent keeps the audio", async () => {
    const { uid, file } = await reviewedWithAudio();
    const report = await pull(options({ now: afterDays(30), audioDeleteEnabled: true, hasValidConsent: (u) => u === uid }));
    expect(nonZeroAudio(report)).toEqual({});
    expect(fs.existsSync(file)).toBe(true);
  });

  it("an unreviewed submission is never deleted, and is reported after more than ninety days", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    await pull(options());
    const [row] = Array.from(db.rows.values());
    const createdAt = new Date(Date.UTC(2026, 7, 1, 0, 0, 0));
    row.createdAt = createdAt;
    const now = () => new Date(createdAt.getTime() + 90 * DAY_MS + 1);
    const report = await pull(options({ now, audioDeleteEnabled: true }));
    expect(nonZeroAudio(report)).toEqual({ UNREVIEWED_OLD: 1 });
    expect(storedAudioFiles()).toHaveLength(1);
  });

  it("the receiver unreachable: the deletion step still runs, and no results file is tried", async () => {
    const { uid, file } = await reviewedWithAudio();
    const fetchFn = async (): Promise<Response> => {
      throw new Error("connection refused (test)");
    };
    const counted = await pull(options({ fetchFn, now: afterDays(30), audioDeleteEnabled: false }));
    expect(counted.receiverUnreachable).toBe(true);
    expect(nonZeroAudio(counted)).toEqual({ WOULD_DELETE_AUDIO: 1 });
    const deleted = await pull(options({ fetchFn, now: afterDays(30), audioDeleteEnabled: true }));
    expect(nonZeroAudio(deleted)).toEqual({ AUDIO_DELETED: 1 });
    expect(fs.existsSync(file)).toBe(false);
    expect(db.rows.get(uid)!.audioUrl).toBeNull();
    expect(Object.values(deleted.results).every((n) => n === 0)).toBe(true);
  });

  it("a configuration error, or no database, still stops everything before the deletion step", async () => {
    const { file } = await reviewedWithAudio();
    const due = { now: afterDays(30), audioDeleteEnabled: true };
    expect(await pullError(pull(options({ ...due, receiverUrl: "http://example.org/istiqbal.php" })))).toBe("BAD_RECEIVER_URL");
    expect(await pullError(pull(options({ ...due, sheikhSecret: "not-a-secret" })))).toBe("BAD_SHEIKH_SECRET");
    db.ready = false;
    expect(await pullError(pull(options(due)))).toBe("NO_DATABASE");
    expect(fs.existsSync(file)).toBe(true);
  });

  it("a listing failure deletes nothing and is said", async () => {
    await reviewedWithAudio();
    db.audioListFail = true;
    const report = await pull(options({ now: afterDays(30), audioDeleteEnabled: true }));
    expect(nonZeroAudio(report)).toEqual({ AUDIO_LIST_FAILED: 1 });
    expect(storedAudioFiles()).toHaveLength(1);
  });

  it("every audio code has a count, and what is printed names no submission", async () => {
    const { uid } = await reviewedWithAudio();
    const report = await pull(options({ now: afterDays(30) }));
    expect(Object.keys(report.audio).sort()).toEqual([...ALL_AUDIO_CODES].sort());
    expect(formatReport(report, false).join("\n").includes(uid)).toBe(false);
  });
});

// الإذن في الحمولة (المرحلة 7). مجلد الإذن في مجلد الاختبار المؤقت
const GRANTED = { textVersion: 1, granted: true, minor: false };
const idhnDirOf = () => {
  const dir = path.join(tmpDir, "idhn");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
};
const idhnFiles = () => (fs.existsSync(path.join(tmpDir, "idhn")) ? fs.readdirSync(path.join(tmpDir, "idhn")).sort() : []);
const recordOf = (uid: string) => parseIdhnRecord(fs.readFileSync(path.join(idhnDirOf(), `${uid}.json`), "utf8"));

// حمولة الإصدار 1 كما كانت الصفحة تبنيها قبل الإذن
function payloadV1(sound: Uint8Array): Uint8Array {
  const { consent: _none, ...v1 } = info();
  const desc = new TextEncoder().encode(JSON.stringify(v1));
  const out = new Uint8Array(PAYLOAD_PREFIX_BYTES + desc.length + sound.length);
  out.set(new TextEncoder().encode(PAYLOAD_MAGIC), 0);
  out[4] = PAYLOAD_VERSION_NO_CONSENT;
  new DataView(out.buffer).setUint32(5, desc.length);
  out.set(desc, PAYLOAD_PREFIX_BYTES);
  out.set(sound, PAYLOAD_PREFIX_BYTES + desc.length);
  return out;
}

describe("consent in the payload (version 2)", () => {
  it("with consent: the audio copy and its record are written, the submission inserted, and the report says so", async () => {
    const sound = randomAudio();
    const uploadId = await upload(STUDENT_A, buildPayload(info({ consent: GRANTED }), sound));
    const report = await pull(options({ idhnDir: idhnDirOf() }));
    expect(nonZero(report)).toEqual({ INSERTED: 1 });
    expect(report.consent).toEqual({ SAVED: 1, WOULD_SAVE: 0 });
    const uid = submissionUidFor(STUDENT_A, uploadId);
    expect(idhnFiles()).toEqual([`${uid}.json`, `${uid}.webm`]);
    expect(Buffer.from(fs.readFileSync(path.join(idhnDirOf(), `${uid}.webm`))).equals(Buffer.from(sound))).toBe(true);
    expect(recordOf(uid)).toMatchObject({
      source: "STUDENT_PAGE",
      grantedAt: "2026-11-17T10:11:12Z",
      minor: false,
      grantedBy: "SELF",
      scope: "SIRAJ_ONLY",
      textVersion: 1,
      withdrawnAt: null,
    });
    const text = formatReport(report, false).join("\n");
    expect(text).toMatch(/^CONSENT SAVED: 1$/m);
    expect(text.includes(uid)).toBe(false);
  });

  it("a minor's consent is the guardian's", async () => {
    const uploadId = await upload(STUDENT_A, buildPayload(info({ consent: { ...GRANTED, minor: true } }), randomAudio()));
    await pull(options({ idhnDir: idhnDirOf() }));
    expect(recordOf(submissionUidFor(STUDENT_A, uploadId))).toMatchObject({ minor: true, grantedBy: "GUARDIAN" });
  });

  it("without consent, or from a version 1 page: inserted, and nothing is written in the consent folder", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    await upload(STUDENT_A, payloadV1(randomAudio()));
    const report = await pull(options({ idhnDir: idhnDirOf() }));
    expect(nonZero(report)).toEqual({ INSERTED: 2 });
    expect(report.consent).toEqual({ SAVED: 0, WOULD_SAVE: 0 });
    expect(idhnFiles()).toEqual([]);
  });

  it("a failed consent write keeps the envelope and inserts nothing; the next pull writes it and inserts", async () => {
    await upload(STUDENT_A, buildPayload(info({ consent: GRANTED }), randomAudio()));
    const first = await pull(options({ idhnDir: path.join(tmpDir, "missing") }));
    expect(nonZero(first)).toEqual({ CONSENT_WRITE_FAILED: 1 });
    expect(db.creates).toBe(0);
    expect(pending()).toBe(1);
    expect(formatReport(first, false)).toContain("RESULT: SOME ENVELOPES REMAIN ON THE RECEIVER");
    const second = await pull(options({ idhnDir: idhnDirOf() }));
    expect(nonZero(second)).toEqual({ INSERTED: 1 });
    expect(second.consent.SAVED).toBe(1);
  });

  it("the consent is written before the insert: a failed insert leaves it, and the next pull inserts without writing it again", async () => {
    const uploadId = await upload(STUDENT_A, buildPayload(info({ consent: GRANTED }), randomAudio()));
    const uid = submissionUidFor(STUDENT_A, uploadId);
    db.failCreate = true;
    expect(nonZero(await pull(options({ idhnDir: idhnDirOf() })))).toEqual({ INSERT_FAILED: 1 });
    const written = fs.readFileSync(path.join(idhnDirOf(), `${uid}.json`), "utf8");
    db.failCreate = false;
    const second = await pull(options({ idhnDir: idhnDirOf() }));
    expect(nonZero(second)).toEqual({ INSERTED: 1 });
    expect(second.consent.SAVED).toBe(1);
    expect(fs.readFileSync(path.join(idhnDirOf(), `${uid}.json`), "utf8")).toBe(written);
  });

  it("the dry run counts the consent and writes nothing", async () => {
    await upload(STUDENT_A, buildPayload(info({ consent: GRANTED }), randomAudio()));
    const report = await pull(options({ dryRun: true, idhnDir: idhnDirOf() }));
    expect(nonZero(report)).toEqual({ WOULD_INSERT: 1 });
    expect(report.consent).toEqual({ SAVED: 0, WOULD_SAVE: 1 });
    expect(idhnFiles()).toEqual([]);
    expect(formatReport(report, true)).toContain("CONSENT WOULD_SAVE: 1");
  });
});

// يرفع كما ترفع الصفحة، ويعيد الحالة والرمز، ولا يشترط النجاح
async function tryUpload(studentId: string): Promise<{ status: number; error: unknown }> {
  const uploadId = newUploadId();
  const envelope = await sealEnvelope(buildPayload(info(), randomAudio()), keys.publicKey, { studentId, uploadId });
  const response = await fetch(`${base}${ENDPOINT_PATH}?action=upload`, {
    method: "POST",
    headers: { [HEADER_STUDENT]: studentId, [HEADER_SEAL]: seals[studentId], [HEADER_UPLOAD]: uploadId, "Content-Type": UPLOAD_CONTENT_TYPE },
    body: envelope,
  });
  const body = (await response.json()) as Record<string, unknown>;
  return { status: response.status, error: body.error };
}

const revokedOnReceiver = () => parseRevokedList(fs.readFileSync(defaultRevokedFile(dataDir)));
const actionOf = (url: string) => new URL(url).searchParams.get("action") ?? "";

describe("the revoked list (stage 8)", () => {
  it("a live pull puts the whole list right after listing, before any fetch: the revoked ids and their results names", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    const calls: string[] = [];
    const fetchFn = async (url: string, init: RequestInit) => {
      calls.push(actionOf(url));
      return fetch(url, init);
    };
    const report = await pull(options({ fetchFn }));
    expect(report.revokedList).toBe("PUT");
    expect(calls.slice(0, 3)).toEqual(["list", "revoked_put", "fetch"]);
    expect(revokedOnReceiver()).toEqual({ ids: [STUDENT_REVOKED], resultsNames: [await resultsName(secretOf(roster, STUDENT_REVOKED))] });
    const lines = formatReport(report, false);
    expect(lines).toContain("REVOKED_LIST: PUT");
    expect(lines[lines.length - 1]).toBe("RESULT: DONE");
  });

  it("after the pull, the revoked student's upload and results are refused, and the others go on", async () => {
    await pull(options());
    expect(await tryUpload(STUDENT_REVOKED)).toEqual({ status: 403, error: "REVOKED" });
    expect((await tryUpload(STUDENT_A)).status).toBe(200);
    expect((await getResults(secretOf(roster, STUDENT_REVOKED))).status).toBe(403);
    expect((await getResults(secretOf(roster, STUDENT_A))).status).toBe(200);
  });

  it("an empty list replaces the old one when no one is revoked", async () => {
    fs.writeFileSync(defaultRevokedFile(dataDir), encodeRevokedList({ ids: ["t_old"], resultsNames: [] }));
    const active = addStudent(emptyRoster(), { id: STUDENT_A, kunya: KUNYA_A, resultsSecret: generateSecret() });
    expect((await pull(options({ roster: active }))).revokedList).toBe("PUT");
    expect(revokedOnReceiver()).toEqual({ ids: [], resultsNames: [] });
  });

  it("the dry run builds the list and puts nothing", async () => {
    const before = fs.readFileSync(defaultRevokedFile(dataDir));
    const report = await pull(options({ dryRun: true }));
    expect(report.revokedList).toBe("WOULD_PUT");
    expect(fs.readFileSync(defaultRevokedFile(dataDir)).equals(before)).toBe(true);
    expect(formatReport(report, true)).toContain("REVOKED_LIST: WOULD_PUT");
  });

  it("a refused list is the last line, and the envelopes are still pulled", async () => {
    await upload(STUDENT_A, buildPayload(info(), randomAudio()));
    const fetchFn = async (url: string, init: RequestInit) =>
      actionOf(url) === "revoked_put"
        ? new Response(JSON.stringify({ ok: false, error: "SERVER_ERROR" }), { status: 500 })
        : fetch(url, init);
    const report = await pull(options({ fetchFn }));
    expect(report.revokedList).toBe("PUT_FAILED");
    expect(nonZero(report)).toEqual({ INSERTED: 1 });
    const lines = formatReport(report, false);
    expect(lines).toContain("REVOKED_LIST: PUT_FAILED");
    expect(lines[lines.length - 1]).toBe("RESULT: REVOKED LIST NOT UPDATED");
  });

  it("an unreachable receiver: no list is tried, and no list line is printed", async () => {
    const fetchFn = async (): Promise<Response> => {
      throw new Error("connection refused (test)");
    };
    const report = await pull(options({ fetchFn }));
    expect(report.revokedList).toBe("SKIPPED");
    expect(formatReport(report, false).some((line) => line.startsWith("REVOKED_LIST"))).toBe(false);
  });

  it("the list sent holds no secret, no kunya, and no active student", async () => {
    await pull(options());
    const text = fs.readFileSync(defaultRevokedFile(dataDir), "utf8");
    for (const value of [sheikhSecret, sealSecret, KUNYA_A, KUNYA_REVOKED, STUDENT_A, ...roster.students.map((s) => s.resultsSecret)]) {
      expect(text.includes(value)).toBe(false);
    }
  });
});
