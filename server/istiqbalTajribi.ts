// المستقبِل التجريبي: نسخة node من ملف الاستقبال، للتجربة على الحاسوب قبل الاستضافة.
// يتبع العقد AQD_ISTIQBAL.md حرفًا بحرف، وأرقام الفحوص في التعليقات هي أرقام القسم ٦ منه.
// يستمع على 127.0.0.1 وحده. لا يستورده خادم الأداة ولا يدخل في بنائه.
// التشغيل اليدوي بيد الشيخ، بعد توليد السرّين:
//   npx tsx server/istiqbalTajribi.ts
// والمجلد بـSIRAJ_ISTIQBAL_DIR والمنفذ بـSIRAJ_ISTIQBAL_PORT.

import crypto from "crypto";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import {
  ACTION_DELETE,
  ACTION_FETCH,
  ACTION_LIST,
  ACTION_METHODS,
  ACTION_PARAM,
  ACTION_RESULTS_DELETE,
  ACTION_RESULTS_GET,
  ACTION_RESULTS_PUT,
  ACTION_REVOKED_PUT,
  ACTION_UPLOAD,
  ENDPOINT_PATH,
  ENVELOPE_FILE_SUFFIX,
  ERROR_STATUS,
  HEADER_RESULTS,
  HEADER_SEAL,
  HEADER_SHEIKH,
  HEADER_STUDENT,
  HEADER_UPLOAD,
  LEFTOVER_MAX_AGE_SECONDS,
  MAX_ENVELOPE_BYTES,
  MAX_PENDING_PER_STUDENT,
  MAX_RESULT_FILES,
  MAX_REVOKED_LIST_BYTES,
  MAX_TOTAL_BYTES,
  META_FILE_SUFFIX,
  MIN_ENVELOPE_BYTES,
  NAME_PARAM,
  PART_FILE_SUFFIX,
  type ReceiverErrorCode,
  RESULTS_FILE_BYTES,
  RESULTS_FILE_SUFFIX,
  RESULTS_MAGIC,
  RESULTS_NAME_PATTERN,
  RESULTS_VERSION,
  STORED_NAME_PATTERN,
  STORED_NAME_RANDOM_BYTES,
  UPLOAD_CONTENT_TYPE,
} from "../shared/istiqbalConst";
import { parseRevokedList, type RevokedList } from "../shared/mulghun";
import { checkStudent, constantTimeEqualText } from "../shared/rabitKhass";
import { SECRET_PATTERN } from "../shared/rabitKhassConst";
import { BINDING_ID_PATTERN, ENVELOPE_MAGIC, ENVELOPE_VERSION } from "../shared/tashfirConst";
import { assertOutsideRepo, pathExists, privatePaths, readOwnerOnly, RefusedError, runScript } from "./hifzKhass";

export const LISTEN_HOST = "127.0.0.1";

export type ReceiverLimits = {
  maxEnvelopeBytes: number;
  maxPendingPerStudent: number;
  maxTotalBytes: number;
  maxResultFiles: number;
};

export const DEFAULT_LIMITS: ReceiverLimits = {
  maxEnvelopeBytes: MAX_ENVELOPE_BYTES,
  maxPendingPerStudent: MAX_PENDING_PER_STUDENT,
  maxTotalBytes: MAX_TOTAL_BYTES,
  maxResultFiles: MAX_RESULT_FILES,
};

// عمليات الملفات التي قد تفشل في منتصف الحفظ أو المسح
export type FileOps = {
  writePart: (file: string, data: Buffer) => void;
  rename: (from: string, to: string) => void;
  unlink: (file: string) => void;
};

const DEFAULT_FILE_OPS: FileOps = {
  // wx: يفشل إن وُجد الملف
  writePart: (file, data) => fs.writeFileSync(file, data, { flag: "wx", mode: 0o600 }),
  rename: (from, to) => fs.renameSync(from, to),
  unlink: (file) => fs.unlinkSync(file),
};

export type ReceiverOptions = {
  dataDir: string;
  // مجلد ملفات النتائج. الافتراضي بجوار مجلد الأغلفة، باسمه ثم _natija
  resultsDir?: string;
  sealSecret: string;
  sheikhSecret: string;
  // ملف قائمة الملغَين كما رفعها السحب بـrevoked_put (المرحلة 8). يُقرأ عند كل رفع وكل قراءة نتائج،
  // فيسري الإلغاء بلا إعادة تشغيل. لا ملف: لا يُقبل رفع ولا قراءة نتائج، كما في ملف PHP. الافتراضي defaultRevokedFile
  revokedFile?: string;
  // للاختبارات وحدها. الافتراضي هو الثوابت المشتركة
  limits?: Partial<ReceiverLimits>;
  now?: () => Date;
  // للاختبارات وحدها: ليُحدث الاختبار عطلًا في الملفات عمدًا
  fileOps?: Partial<FileOps>;
};

// ملف قائمة الملغَين الافتراضي: بجوار مجلد الأغلفة، باسمه ثم _mulghun.json، خارج مجلد الأغلفة ومجلد النتائج
export function defaultRevokedFile(dataDir: string): string {
  return `${path.resolve(dataDir)}_mulghun.json`;
}

type Meta = { studentId: string; uploadId: string; bytes: number; receivedAt: string };
type Entry = Meta & { name: string };

// فشل له رمز في العقد
class Failure extends Error {
  readonly code: ReceiverErrorCode;
  constructor(code: ReceiverErrorCode) {
    super(code);
    this.code = code;
  }
}

const MAGIC_BYTES = Buffer.from(ENVELOPE_MAGIC, "ascii");
const VERSION_OFFSET = MAGIC_BYTES.length;
const RESULTS_MAGIC_BYTES = Buffer.from(RESULTS_MAGIC, "ascii");

function commonHeaders(): Record<string, string> {
  return { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const text = JSON.stringify(body);
  res.writeHead(status, {
    ...commonHeaders(),
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(text)),
  });
  res.end(text);
}

function sendError(res: http.ServerResponse, code: ReceiverErrorCode): void {
  sendJson(res, ERROR_STATUS[code], { ok: false, error: code });
}

function header(req: http.IncomingMessage, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  return typeof value === "string" ? value : undefined;
}

// إن تكرر المعامل فالمعتبر آخره، كما في PHP
function lastParam(params: URLSearchParams, key: string): string | undefined {
  const all = params.getAll(key);
  return all.length > 0 ? all[all.length - 1] : undefined;
}

function isPlainFile(file: string): boolean {
  try {
    return fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
}

// يقرأ الجسم حتى الحد. يعيد null إن زاد عليه، ويترك الباقي يُهمل دون أن يُحفظ في الذاكرة.
// وإن انقطع الرفع قبل آخره رُفض، فلا يبقى الطلب معلّقًا ولا يُحفظ منه شيء
function readBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    // انقطع قبل أن تبدأ القراءة، أثناء فحص الختم: حدث الإغلاق مضى، فلا ينتظَر
    if (req.destroyed && !req.complete) {
      reject(new Error("the upload was cut before its end"));
      return;
    }
    const chunks: Buffer[] = [];
    let total = 0;
    const cleanup = () => {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("close", onClose);
    };
    const onData = (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        cleanup();
        req.resume();
        resolve(null);
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      resolve(Buffer.concat(chunks));
    };
    const onError = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("the upload was cut before its end"));
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
    req.on("close", onClose);
  });
}

function parseMeta(text: string): Meta {
  const data = JSON.parse(text) as Record<string, unknown>;
  if (typeof data !== "object" || data === null) throw new Error("meta file is not an object");
  const { studentId, uploadId, bytes, receivedAt } = data;
  if (typeof studentId !== "string" || !BINDING_ID_PATTERN.test(studentId)) throw new Error("meta file: bad studentId");
  if (typeof uploadId !== "string" || !BINDING_ID_PATTERN.test(uploadId)) throw new Error("meta file: bad uploadId");
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0) throw new Error("meta file: bad bytes");
  if (typeof receivedAt !== "string") throw new Error("meta file: bad receivedAt");
  return { studentId, uploadId, bytes, receivedAt };
}

// ينشئ المستقبِل ولا يبدأ الاستماع. الاستماع بـlistenLocal وحدها
export function createReceiver(options: ReceiverOptions): http.Server {
  if (!SECRET_PATTERN.test(options.sealSecret) || !SECRET_PATTERN.test(options.sheikhSecret)) {
    throw new Error("the seal secret and the sheikh secret must have the expected shape");
  }
  if (options.sealSecret === options.sheikhSecret) {
    throw new Error("the seal secret and the sheikh secret must differ");
  }
  const limits: ReceiverLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const ops: FileOps = { ...DEFAULT_FILE_OPS, ...options.fileOps };
  const dataDir = path.resolve(options.dataDir);
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const resultsDir = path.resolve(options.resultsDir ?? `${dataDir}_natija`);
  fs.mkdirSync(resultsDir, { recursive: true, mode: 0o700 });
  const revokedFile = path.resolve(options.revokedFile ?? defaultRevokedFile(dataDir));

  // قائمة الملغَين كما رُفعت. null: لا ملف. وإن عُطب الملف رُمي خطأ فرُدّ SERVER_ERROR، فلا يُقبل شيء
  function readRevokedList(): RevokedList | null {
    if (!isPlainFile(revokedFile)) return null;
    return parseRevokedList(fs.readFileSync(revokedFile));
  }

  // مسار ملف النتائج من اسم على النمط وحده، في مجلد النتائج نفسه
  function resultsPath(name: string): string {
    if (!RESULTS_NAME_PATTERN.test(name)) throw new Error("results name is outside the pattern");
    const file = path.join(resultsDir, name + RESULTS_FILE_SUFFIX);
    if (path.dirname(file) !== resultsDir) throw new Error("results path left the results folder");
    return file;
  }

  function resultsNameHeader(req: http.IncomingMessage): string {
    const name = header(req, HEADER_RESULTS);
    if (name === undefined || !RESULTS_NAME_PATTERN.test(name)) throw new Failure("BAD_NAME");
    return name;
  }

  function resultFileCount(): number {
    let count = 0;
    const files = fs.readdirSync(resultsDir);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.endsWith(RESULTS_FILE_SUFFIX)) continue;
      if (!RESULTS_NAME_PATTERN.test(file.slice(0, -RESULTS_FILE_SUFFIX.length))) continue;
      if (isPlainFile(path.join(resultsDir, file))) count += 1;
    }
    return count;
  }

  // بقايا ملفات النتائج: ملف .part مضى عليه أكثر من LEFTOVER_MAX_AGE_SECONDS
  function removeResultLeftovers(nowMs: number): void {
    const files = fs.readdirSync(resultsDir);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const suffix = RESULTS_FILE_SUFFIX + PART_FILE_SUFFIX;
      if (!file.endsWith(suffix) || !RESULTS_NAME_PATTERN.test(file.slice(0, -suffix.length))) continue;
      const full = path.join(resultsDir, file);
      try {
        const stat = fs.lstatSync(full);
        if (stat.isFile() && nowMs - stat.mtimeMs > LEFTOVER_MAX_AGE_SECONDS * 1000) ops.unlink(full);
      } catch (error) {
        console.error(`istiqbal: could not remove leftover ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  // المسار يُبنى من اسم على النمط وحده، ثم يُتحقق أنه في المجلد نفسه
  function storedPath(name: string, suffix: string): string {
    if (!STORED_NAME_PATTERN.test(name)) throw new Error("stored name is outside the pattern");
    const file = path.join(dataDir, name + suffix);
    if (path.dirname(file) !== dataDir) throw new Error("stored path left the data folder");
    return file;
  }

  // ما ينتظر: كل ملف وصف له غلاف بجواره
  function readEntries(): Entry[] {
    const entries: Entry[] = [];
    const files = fs.readdirSync(dataDir);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.endsWith(META_FILE_SUFFIX)) continue;
      const name = file.slice(0, -META_FILE_SUFFIX.length);
      if (!STORED_NAME_PATTERN.test(name)) continue;
      if (!isPlainFile(storedPath(name, ENVELOPE_FILE_SUFFIX))) continue;
      const meta = parseMeta(fs.readFileSync(storedPath(name, META_FILE_SUFFIX), "utf8"));
      entries.push({ name, ...meta });
    }
    entries.sort((a, b) => {
      if (a.receivedAt !== b.receivedAt) return a.receivedAt < b.receivedAt ? -1 : 1;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    });
    return entries;
  }

  // مجموع أطوال الأغلفة المحفوظة، دون ملفات الوصف
  function totalEnvelopeBytes(): number {
    let total = 0;
    const files = fs.readdirSync(dataDir);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!file.endsWith(ENVELOPE_FILE_SUFFIX)) continue;
      const name = file.slice(0, -ENVELOPE_FILE_SUFFIX.length);
      if (!STORED_NAME_PATTERN.test(name)) continue;
      const stat = fs.lstatSync(path.join(dataDir, file));
      if (stat.isFile()) total += stat.size;
    }
    return total;
  }

  // يمسح ملفًّا إن وُجد، ولا يرمي: يُستعمل بعد عطل، فلا يحجب العطلَ الأصلي
  function removeQuietly(file: string): void {
    try {
      if (pathExists(file)) ops.unlink(file);
    } catch (error) {
      console.error(`istiqbal: could not remove ${path.basename(file)}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  // يكتب في ملف مؤقت ثم يسمّيه باسمه، فلا يظهر ملف نصف مكتوب. وإن فشل مُسح المؤقت
  function writeWhole(file: string, data: Buffer): void {
    const part = file + PART_FILE_SUFFIX;
    try {
      ops.writePart(part, data);
      ops.rename(part, file);
    } catch (error) {
      removeQuietly(part);
      throw error;
    }
  }

  // هل الملف من البقايا: ملف .part لغلاف أو وصف، أو غلاف ليس له ملف وصف
  function isLeftover(file: string): boolean {
    if (file.endsWith(PART_FILE_SUFFIX)) {
      const base = file.slice(0, -PART_FILE_SUFFIX.length);
      return [ENVELOPE_FILE_SUFFIX, META_FILE_SUFFIX].some(
        (suffix) => base.endsWith(suffix) && STORED_NAME_PATTERN.test(base.slice(0, -suffix.length)),
      );
    }
    if (file.endsWith(ENVELOPE_FILE_SUFFIX)) {
      const name = file.slice(0, -ENVELOPE_FILE_SUFFIX.length);
      return STORED_NAME_PATTERN.test(name) && !pathExists(storedPath(name, META_FILE_SUFFIX));
    }
    return false;
  }

  // يمسح البقايا التي مضى عليها أكثر من LEFTOVER_MAX_AGE_SECONDS. فشل المسح يُسجَّل ولا يمنع الرفع
  function removeLeftovers(nowMs: number): void {
    const files = fs.readdirSync(dataDir);
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (!isLeftover(file)) continue;
      const full = path.join(dataDir, file);
      try {
        const stat = fs.lstatSync(full);
        if (stat.isFile() && nowMs - stat.mtimeMs > LEFTOVER_MAX_AGE_SECONDS * 1000) ops.unlink(full);
      } catch (error) {
        console.error(`istiqbal: could not remove leftover ${file}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  function sheikhAllowed(req: http.IncomingMessage): boolean {
    const presented = header(req, HEADER_SHEIKH);
    if (presented === undefined || !SECRET_PATTERN.test(presented)) return false;
    return constantTimeEqualText(presented, options.sheikhSecret);
  }

  function storedNameParam(params: URLSearchParams): string {
    const name = lastParam(params, NAME_PARAM);
    if (name === undefined || !STORED_NAME_PATTERN.test(name)) throw new Failure("BAD_NAME");
    return name;
  }

  async function upload(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // 4: المعرّف والختم. والقائمة تُقرأ بعده، فلا يُكشف شيء منها لختم خاطئ
    const studentId = header(req, HEADER_STUDENT);
    const check = await checkStudent({
      sealSecret: options.sealSecret,
      studentId,
      seal: header(req, HEADER_SEAL),
      revokedIds: new Set<string>(),
    });
    if (check !== "OK" || studentId === undefined) throw new Failure("FORBIDDEN");
    // 5: قائمة الملغَين
    const revokedList = readRevokedList();
    if (revokedList === null) throw new Failure("NO_REVOKED_LIST");
    // 6: الإلغاء
    if (revokedList.ids.includes(studentId)) throw new Failure("REVOKED");

    // 7: معرّف الرفع
    const uploadId = header(req, HEADER_UPLOAD);
    if (uploadId === undefined || !BINDING_ID_PATTERN.test(uploadId)) throw new Failure("BAD_UPLOAD_ID");

    // 8: نوع المحتوى
    if (header(req, "Content-Type") !== UPLOAD_CONTENT_TYPE) throw new Failure("BAD_REQUEST");

    // 9: الطول المعلن، قبل قراءة الجسم
    const declared = header(req, "Content-Length");
    if (declared !== undefined) {
      if (!/^[0-9]+$/.test(declared)) throw new Failure("BAD_REQUEST");
      if (Number(declared) > limits.maxEnvelopeBytes) throw new Failure("TOO_LARGE");
    }

    // 10: الطول المقروء
    const body = await readBody(req, limits.maxEnvelopeBytes);
    if (body === null) throw new Failure("TOO_LARGE");

    // 11: المقروء غير المعلن: رفع انقطع. محلل node يمنع هذا قبل الوصول إلى هنا، والفحص للمطابقة مع PHP
    if (declared !== undefined && body.length !== Number(declared)) throw new Failure("TRUNCATED");

    // 12 إلى 15: العلامة والإصدار وأصغر طول
    if (body.length < VERSION_OFFSET + 1) throw new Failure("TRUNCATED");
    if (!body.subarray(0, MAGIC_BYTES.length).equals(MAGIC_BYTES)) throw new Failure("BAD_MAGIC");
    if (body[VERSION_OFFSET] !== ENVELOPE_VERSION) throw new Failure("BAD_VERSION");
    if (body.length < MIN_ENVELOPE_BYTES) throw new Failure("TRUNCATED");

    // 16 إلى 19: من هنا إلى آخر الدالة لا انتظار، فلا يدخل بين الفحص والحفظ رفع آخر
    const now = options.now?.() ?? new Date();
    removeLeftovers(now.getTime());
    const pending = readEntries().filter((entry) => entry.studentId === studentId).length;
    if (pending >= limits.maxPendingPerStudent) throw new Failure("TOO_MANY_PENDING");
    if (totalEnvelopeBytes() + body.length > limits.maxTotalBytes) throw new Failure("STORAGE_FULL");

    // الاسم من الخادم وحده، عشوائيًّا
    let name = crypto.randomBytes(STORED_NAME_RANDOM_BYTES).toString("hex");
    while (pathExists(storedPath(name, ENVELOPE_FILE_SUFFIX)) || pathExists(storedPath(name, META_FILE_SUFFIX))) {
      name = crypto.randomBytes(STORED_NAME_RANDOM_BYTES).toString("hex");
    }
    const receivedAt = `${now.toISOString().slice(0, 19)}Z`;
    const meta: Meta = { studentId, uploadId, bytes: body.length, receivedAt };
    const envelopeFile = storedPath(name, ENVELOPE_FILE_SUFFIX);
    writeWhole(envelopeFile, body);
    try {
      writeWhole(storedPath(name, META_FILE_SUFFIX), Buffer.from(`${JSON.stringify(meta)}\n`, "utf8"));
    } catch (error) {
      // غلاف بلا وصف لا يراه الشيخ ويُحسب من المجموع، فيُمسح
      removeQuietly(envelopeFile);
      throw error;
    }

    sendJson(res, 200, { ok: true });
  }

  function list(res: http.ServerResponse): void {
    sendJson(res, 200, { ok: true, items: readEntries() });
  }

  function fetchOne(params: URLSearchParams, res: http.ServerResponse): void {
    const file = storedPath(storedNameParam(params), ENVELOPE_FILE_SUFFIX);
    if (!isPlainFile(file)) throw new Failure("NOT_FOUND");
    const bytes = fs.readFileSync(file);
    res.writeHead(200, {
      ...commonHeaders(),
      "Content-Type": UPLOAD_CONTENT_TYPE,
      "Content-Length": String(bytes.length),
    });
    res.end(bytes);
  }

  function deleteOne(params: URLSearchParams, res: http.ServerResponse): void {
    const name = storedNameParam(params);
    const envelope = storedPath(name, ENVELOPE_FILE_SUFFIX);
    if (!isPlainFile(envelope)) throw new Failure("NOT_FOUND");
    // الغلاف أولًا: إن فشل بقي وصفه فبقي ظاهرًا للشيخ، ويعيد المسح. وصف بلا غلاف لا يُعرض ولا يُحسب
    ops.unlink(envelope);
    const meta = storedPath(name, META_FILE_SUFFIX);
    if (pathExists(meta)) ops.unlink(meta);
    sendJson(res, 200, { ok: true });
  }

  // ملف النتائج لأي أحد بالاسم المشتق. لا سرّ ولا ختم: الاسم لا يُخمَّن، والملف لا يُفك إلا بسرّ النتائج.
  // والطالب الملغى يُرفض باسم ملفه في قائمة الملغَين (المرحلة 8)
  function resultsGet(req: http.IncomingMessage, res: http.ServerResponse): void {
    // 4: الاسم
    const name = resultsNameHeader(req);
    // 5: قائمة الملغَين
    const revokedList = readRevokedList();
    if (revokedList === null) throw new Failure("NO_REVOKED_LIST");
    // 6: الإلغاء
    if (revokedList.resultsNames.includes(name)) throw new Failure("REVOKED");
    // 7: وجود الملف
    const file = resultsPath(name);
    if (!isPlainFile(file)) throw new Failure("NOT_FOUND");
    const bytes = fs.readFileSync(file);
    res.writeHead(200, {
      ...commonHeaders(),
      "Content-Type": UPLOAD_CONTENT_TYPE,
      "Content-Length": String(bytes.length),
    });
    res.end(bytes);
  }

  // يحلّ محل ملف الطالب نفسه. السرّ فُحص قبله
  async function resultsPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // 5: الاسم
    const name = resultsNameHeader(req);
    // 6: نوع المحتوى
    if (header(req, "Content-Type") !== UPLOAD_CONTENT_TYPE) throw new Failure("BAD_REQUEST");
    // 7: الطول المعلن
    const declared = header(req, "Content-Length");
    if (declared !== undefined) {
      if (!/^[0-9]+$/.test(declared)) throw new Failure("BAD_REQUEST");
      if (Number(declared) > RESULTS_FILE_BYTES) throw new Failure("TOO_LARGE");
    }
    // 8 و9: الطول المقروء، ثم موافقته المعلن
    const body = await readBody(req, RESULTS_FILE_BYTES);
    if (body === null) throw new Failure("TOO_LARGE");
    if (declared !== undefined && body.length !== Number(declared)) throw new Failure("TRUNCATED");
    // 10 إلى 13: العلامة والإصدار والطول الثابت
    if (body.length < RESULTS_MAGIC_BYTES.length + 1) throw new Failure("TRUNCATED");
    if (!body.subarray(0, RESULTS_MAGIC_BYTES.length).equals(RESULTS_MAGIC_BYTES)) throw new Failure("BAD_MAGIC");
    if (body[RESULTS_MAGIC_BYTES.length] !== RESULTS_VERSION) throw new Failure("BAD_VERSION");
    if (body.length !== RESULTS_FILE_BYTES) throw new Failure("TRUNCATED");
    // 14 إلى 16 بلا انتظار: البقايا، ثم حد العدد لملف جديد، ثم الحفظ مكان السابق
    removeResultLeftovers((options.now?.() ?? new Date()).getTime());
    const file = resultsPath(name);
    if (!isPlainFile(file) && resultFileCount() >= limits.maxResultFiles) throw new Failure("STORAGE_FULL");
    writeWhole(file, body);
    sendJson(res, 200, { ok: true });
  }

  function resultsDelete(req: http.IncomingMessage, res: http.ServerResponse): void {
    const file = resultsPath(resultsNameHeader(req));
    if (!isPlainFile(file)) throw new Failure("NOT_FOUND");
    ops.unlink(file);
    sendJson(res, 200, { ok: true });
  }

  // قائمة الملغَين كاملة، تحلّ محل السابقة. السرّ فُحص قبله. تُحفظ كما وصلت بعد فحصها
  async function revokedPut(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // 5: نوع المحتوى
    if (header(req, "Content-Type") !== UPLOAD_CONTENT_TYPE) throw new Failure("BAD_REQUEST");
    // 6: الطول المعلن
    const declared = header(req, "Content-Length");
    if (declared !== undefined) {
      if (!/^[0-9]+$/.test(declared)) throw new Failure("BAD_REQUEST");
      if (Number(declared) > MAX_REVOKED_LIST_BYTES) throw new Failure("TOO_LARGE");
    }
    // 7 و8: الطول المقروء، ثم موافقته المعلن
    const body = await readBody(req, MAX_REVOKED_LIST_BYTES);
    if (body === null) throw new Failure("TOO_LARGE");
    if (declared !== undefined && body.length !== Number(declared)) throw new Failure("TRUNCATED");
    // 9: الصيغة. فإن رُفضت بقيت القائمة السابقة كما هي
    try {
      parseRevokedList(body);
    } catch {
      throw new Failure("BAD_REVOKED_LIST");
    }
    // 10 بلا انتظار: الحفظ مكان السابقة. ولا يكتبها غير هذا الطلب، فمؤقتٌ قبله بقيةُ عطل، فيُمسح
    removeQuietly(revokedFile + PART_FILE_SUFFIX);
    writeWhole(revokedFile, body);
    sendJson(res, 200, { ok: true });
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // 1: المسار كما وصل، حرفًا بحرف، بلا تطبيع
    const rawUrl = req.url ?? "";
    const queryAt = rawUrl.indexOf("?");
    const rawPath = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);
    if (rawPath !== ENDPOINT_PATH) throw new Failure("NOT_FOUND");
    const params = new URLSearchParams(queryAt === -1 ? "" : rawUrl.slice(queryAt + 1));

    // 2: الطلب
    const action = lastParam(params, ACTION_PARAM);
    if (action === undefined || !Object.prototype.hasOwnProperty.call(ACTION_METHODS, action)) {
      throw new Failure("BAD_REQUEST");
    }

    // 3: الطريقة
    if (req.method !== ACTION_METHODS[action as keyof typeof ACTION_METHODS]) {
      throw new Failure("METHOD_NOT_ALLOWED");
    }

    if (action === ACTION_UPLOAD) {
      await upload(req, res);
      return;
    }

    if (action === ACTION_RESULTS_GET) {
      resultsGet(req, res);
      return;
    }

    // 4 لطلبات الشيخ: السرّ. رؤوس الطالب لا تُقرأ هنا أصلًا
    if (!sheikhAllowed(req)) throw new Failure("FORBIDDEN");
    if (action === ACTION_LIST) list(res);
    else if (action === ACTION_FETCH) fetchOne(params, res);
    else if (action === ACTION_DELETE) deleteOne(params, res);
    else if (action === ACTION_RESULTS_PUT) await resultsPut(req, res);
    else if (action === ACTION_RESULTS_DELETE) resultsDelete(req, res);
    else if (action === ACTION_REVOKED_PUT) await revokedPut(req, res);
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((error) => {
      if (error instanceof Failure) {
        sendError(res, error.code);
        return;
      }
      // لا تفصيل في الرد. التفصيل في طرفية الشيخ وحدها
      console.error(`istiqbal: ${error instanceof Error ? error.message : String(error)}`);
      sendError(res, "SERVER_ERROR");
    });
  });
}

// يبدأ الاستماع على العنوان المحلي وحده، ويعيد المنفذ الفعلي
export function listenLocal(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, LISTEN_HOST, () => {
      server.off("error", reject);
      const address = server.address();
      if (address === null || typeof address === "string") {
        reject(new Error("the receiver has no network address"));
        return;
      }
      resolve(address.port);
    });
  });
}

// المنفذ من متغير البيئة، أو الافتراضي
export function portFromEnv(variable: string, fallback: number): number {
  const port = Number(process.env[variable] || String(fallback));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RefusedError(`${variable} is not a valid port`);
  }
  return port;
}

// خيارات المستقبِل من الملفات الخاصة: السرّان من مكانهما الخاص. لا يولّد شيئًا، ولا يقرأ قائمة الطلاب.
// وقائمة الملغَين هي ما رفعه السحب، كما في ملف PHP: قبل أول سحب لا يُقبل رفع ولا قراءة نتائج
export function receiverOptionsFromPrivateFiles(): ReceiverOptions {
  const paths = privatePaths();
  assertOutsideRepo(paths.root);
  const dataDir = path.resolve(process.env.SIRAJ_ISTIQBAL_DIR || path.join(os.homedir(), "siraj_istiqbal_tajribi"));
  assertOutsideRepo(dataDir);
  const resultsDir = `${dataDir}_natija`;
  assertOutsideRepo(resultsDir);
  const revokedFile = defaultRevokedFile(dataDir);
  assertOutsideRepo(revokedFile);
  return {
    dataDir,
    resultsDir,
    revokedFile,
    sealSecret: readOwnerOnly(paths.sealSecretFile).trim(),
    sheikhSecret: readOwnerOnly(paths.sheikhSecretFile).trim(),
  };
}

// التشغيل اليدوي
async function main(): Promise<void> {
  const port = portFromEnv("SIRAJ_ISTIQBAL_PORT", 3900);
  const options = receiverOptionsFromPrivateFiles();
  const dataDir = options.dataDir;
  const server = createReceiver(options);
  const actualPort = await listenLocal(server, port);
  console.log(`LISTENING: http://${LISTEN_HOST}:${actualPort}${ENDPOINT_PATH}`);
  console.log(`DATA DIR: ${dataDir}`);
  console.log(`RESULTS DIR: ${options.resultsDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runScript(main, ["RosterError"]);
}
