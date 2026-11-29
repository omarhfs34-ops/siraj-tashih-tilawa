import fs from "fs";
import http from "http";
import net from "net";
import os from "os";
import path from "path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  ENDPOINT_PATH,
  ERROR_STATUS,
  HEADER_SEAL,
  HEADER_SHEIKH,
  HEADER_STUDENT,
  HEADER_UPLOAD,
  LEFTOVER_MAX_AGE_SECONDS,
  MAX_ENVELOPE_BYTES,
  MAX_PENDING_PER_STUDENT,
  MAX_RESULT_FILES,
  MAX_TOTAL_BYTES,
  MIN_ENVELOPE_BYTES,
  type ReceiverErrorCode,
  STORED_NAME_PATTERN,
  UPLOAD_CONTENT_TYPE,
} from "../shared/istiqbalConst";
import { encodeRevokedList } from "../shared/mulghun";
import { computeSeal, generateSecret } from "../shared/rabitKhass";
import { generateSheikhKeyPair, openEnvelope, sealEnvelope } from "../shared/tashfir";
import { ENVELOPE_MAGIC, ENVELOPE_VERSION } from "../shared/tashfirConst";
import {
  createReceiver,
  DEFAULT_LIMITS,
  defaultRevokedFile,
  listenLocal,
  LISTEN_HOST,
  type ReceiverLimits,
  type ReceiverOptions,
} from "./istiqbalTajribi";

// الأسرار والمفاتيح في الذاكرة وحدها. وكل طلب إلى 127.0.0.1 على منفذ يختاره النظام.
// ما يُكتب على القرص أغلفة اختبار في مجلد مؤقت يُمسح بعد كل اختبار
const sealSecret = generateSecret();
const otherSealSecret = generateSecret();
const sheikhSecret = generateSecret();
const otherSheikhSecret = generateSecret();

const STUDENT_A = "t_studentA";
const STUDENT_B = "t_studentB";
const STUDENT_REVOKED = "t_revoked";
const seals: Record<string, string> = {};
let sheikhKeys: CryptoKeyPair;

type Reply = { status: number; headers: Record<string, string>; bytes: Buffer; json: any };

let tmpDir: string;
let dataDir: string;
let revoked: Set<string>;
let servers: http.Server[];
let base: string;
let port: number;

beforeAll(async () => {
  for (const id of [STUDENT_A, STUDENT_B, STUDENT_REVOKED]) seals[id] = await computeSeal(sealSecret, id);
  sheikhKeys = await generateSheikhKeyPair();
}, 120_000);

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-istiqbal-"));
  dataDir = path.join(tmpDir, "data");
  revoked = new Set([STUDENT_REVOKED]);
  servers = [];
});

afterEach(async () => {
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

// قائمة الملغَين كما يرفعها السحب: المعرّفات التي في revoked، بلا أسماء ملفات نتائج
function writeRevoked(): void {
  fs.mkdirSync(path.dirname(defaultRevokedFile(dataDir)), { recursive: true });
  fs.writeFileSync(defaultRevokedFile(dataDir), encodeRevokedList({ ids: [...revoked], resultsNames: [] }));
}

async function start(limits?: Partial<ReceiverLimits>, now?: () => Date, extra: Partial<ReceiverOptions> = {}): Promise<http.Server> {
  writeRevoked();
  const server = createReceiver({ dataDir, sealSecret, sheikhSecret, limits, now, ...extra });
  servers.push(server);
  port = await listenLocal(server, 0);
  base = `http://${LISTEN_HOST}:${port}`;
  return server;
}

function toReply(status: number, headers: Record<string, string>, bytes: Buffer): Reply {
  let json: any;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    json = undefined;
  }
  return { status, headers, bytes, json };
}

async function call(method: string, query: string, headers: Record<string, string> = {}, body?: Buffer): Promise<Reply> {
  const response = await fetch(`${base}${ENDPOINT_PATH}?${query}`, { method, headers, body });
  const replyHeaders: Record<string, string> = {};
  response.headers.forEach((value, key) => {
    replyHeaders[key] = value;
  });
  return toReply(response.status, replyHeaders, Buffer.from(await response.arrayBuffer()));
}

// طلب خام: المسار يُرسل كما هو بلا تطبيع، والجسم قطعًا بلا طول معلن
function raw(method: string, rawPath: string, headers: Record<string, string> = {}, chunks: Buffer[] = []): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: LISTEN_HOST, port, path: rawPath, method, headers }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (chunk: Buffer) => parts.push(chunk));
      response.on("end", () => {
        const replyHeaders: Record<string, string> = {};
        for (const [key, value] of Object.entries(response.headers)) replyHeaders[key] = String(value);
        resolve(toReply(response.statusCode ?? 0, replyHeaders, Buffer.concat(parts)));
      });
    });
    request.on("error", reject);
    for (const chunk of chunks) request.write(chunk);
    request.end();
  });
}

function fakeEnvelope(size: number = MIN_ENVELOPE_BYTES): Buffer {
  const bytes = Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(Math.min(size, 65536))));
  const envelope = Buffer.alloc(size);
  for (let offset = 0; offset < size; offset += bytes.length) bytes.copy(envelope, offset);
  envelope.write(ENVELOPE_MAGIC, 0, "ascii");
  envelope[ENVELOPE_MAGIC.length] = ENVELOPE_VERSION;
  return envelope;
}

function studentHeaders(id: string, uploadId = "up_0001"): Record<string, string> {
  return {
    [HEADER_STUDENT]: id,
    [HEADER_SEAL]: seals[id],
    [HEADER_UPLOAD]: uploadId,
    "Content-Type": UPLOAD_CONTENT_TYPE,
  };
}

const sheikhHeaders = () => ({ [HEADER_SHEIKH]: sheikhSecret });

function upload(id: string, body: Buffer = fakeEnvelope(), uploadId = "up_0001"): Promise<Reply> {
  return call("POST", "action=upload", studentHeaders(id, uploadId), body);
}

async function listItems(): Promise<any[]> {
  const reply = await call("GET", "action=list", sheikhHeaders());
  expect(reply.status).toBe(200);
  expect(reply.json.ok).toBe(true);
  return reply.json.items;
}

const diskFiles = () => (fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : []);

function expectError(reply: Reply, code: ReceiverErrorCode) {
  expect(reply.json).toEqual({ ok: false, error: code });
  expect(reply.status).toBe(ERROR_STATUS[code]);
  expect(reply.headers["cache-control"]).toBe("no-store");
}

function expectOk(reply: Reply) {
  expect(reply.json).toEqual({ ok: true });
  expect(reply.status).toBe(200);
  expect(reply.headers["cache-control"]).toBe("no-store");
  expect(reply.headers["x-content-type-options"]).toBe("nosniff");
}

describe("receiver: listening and limits", () => {
  it("listens on 127.0.0.1 only", async () => {
    const server = await start();
    const address = server.address();
    expect(typeof address === "object" && address !== null && address.address).toBe("127.0.0.1");
    expect(LISTEN_HOST).toBe("127.0.0.1");
  });

  it("the default limits are the shared constants, and the constants are the decided ones", () => {
    expect(DEFAULT_LIMITS).toEqual({
      maxEnvelopeBytes: MAX_ENVELOPE_BYTES,
      maxPendingPerStudent: MAX_PENDING_PER_STUDENT,
      maxTotalBytes: MAX_TOTAL_BYTES,
      maxResultFiles: MAX_RESULT_FILES,
    });
    expect(MAX_ENVELOPE_BYTES).toBe(10 * 1024 * 1024);
    expect(MAX_PENDING_PER_STUDENT).toBe(20);
    expect(MAX_TOTAL_BYTES).toBe(500 * 1024 * 1024);
    expect(MAX_RESULT_FILES).toBe(1000);
  });

  it("refuses to start with malformed or identical secrets", () => {
    expect(() => createReceiver({ dataDir, sealSecret: "short", sheikhSecret })).toThrow(/expected shape/);
    expect(() => createReceiver({ dataDir, sealSecret, sheikhSecret: "short" })).toThrow(/expected shape/);
    expect(() => createReceiver({ dataDir, sealSecret, sheikhSecret: sealSecret })).toThrow(/differ/);
  });
});

describe("upload: who may upload", () => {
  it("a correct seal is accepted, and the reply carries nothing but ok", async () => {
    await start();
    expectOk(await upload(STUDENT_A));
    expect(diskFiles()).toHaveLength(2);
  });

  it("a wrong, foreign, borrowed or missing seal is rejected, and nothing is saved", async () => {
    await start();
    const good = seals[STUDENT_A];
    const altered = (good[0] === "A" ? "B" : "A") + good.slice(1);
    const alteredLast = good.slice(0, -1) + (good[good.length - 1] === "A" ? "B" : "A");
    const foreign = await computeSeal(otherSealSecret, STUDENT_A);
    for (const seal of [altered, alteredLast, foreign, seals[STUDENT_B], "", good + "A", sheikhSecret, sealSecret]) {
      const headers = { ...studentHeaders(STUDENT_A), [HEADER_SEAL]: seal };
      expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "FORBIDDEN");
    }
    const noSeal = studentHeaders(STUDENT_A);
    delete noSeal[HEADER_SEAL];
    expectError(await call("POST", "action=upload", noSeal, fakeEnvelope()), "FORBIDDEN");
    const noStudent = studentHeaders(STUDENT_A);
    delete noStudent[HEADER_STUDENT];
    expectError(await call("POST", "action=upload", noStudent, fakeEnvelope()), "FORBIDDEN");
    expect(diskFiles()).toEqual([]);
  });

  it("the sheikh secret does not open upload", async () => {
    await start();
    const headers = { ...sheikhHeaders(), [HEADER_UPLOAD]: "up_0001", "Content-Type": UPLOAD_CONTENT_TYPE };
    expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "FORBIDDEN");
    expect(diskFiles()).toEqual([]);
  });

  it("a revoked student is rejected with a correct seal, and revocation takes effect at once", async () => {
    await start();
    expectError(await upload(STUDENT_REVOKED), "REVOKED");
    expectOk(await upload(STUDENT_B));
    revoked.add(STUDENT_B);
    writeRevoked();
    expectError(await upload(STUDENT_B), "REVOKED");
    expect(diskFiles()).toHaveLength(2);
  });

  it("with no revoked list the upload is refused with its own code, and nothing is saved", async () => {
    await start();
    fs.rmSync(defaultRevokedFile(dataDir));
    expectError(await upload(STUDENT_A), "NO_REVOKED_LIST");
    // ولا يُكشف غياب القائمة لختم خاطئ
    const headers = { ...studentHeaders(STUDENT_A), [HEADER_SEAL]: seals[STUDENT_B] };
    expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "FORBIDDEN");
    expect(diskFiles()).toEqual([]);
  });

  it("revocation is not disclosed to a wrong seal", async () => {
    await start();
    const headers = { ...studentHeaders(STUDENT_REVOKED), [HEADER_SEAL]: seals[STUDENT_A] };
    expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "FORBIDDEN");
  });

  it("a student id outside the pattern is rejected", async () => {
    await start();
    for (const id of ["a.b", "..", "t_a/b", "x".repeat(65), "t a"]) {
      const headers = { ...studentHeaders(STUDENT_A), [HEADER_STUDENT]: id };
      expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "FORBIDDEN");
    }
    expect(diskFiles()).toEqual([]);
  });

  it("a missing or malformed upload id is rejected", async () => {
    await start();
    for (const uploadId of ["a.b", "../x", "x".repeat(65), "up 1"]) {
      expectError(await upload(STUDENT_A, fakeEnvelope(), uploadId), "BAD_UPLOAD_ID");
    }
    const headers = studentHeaders(STUDENT_A);
    delete headers[HEADER_UPLOAD];
    expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "BAD_UPLOAD_ID");
    expect(diskFiles()).toEqual([]);
  });

  it("a content type other than the exact one is rejected", async () => {
    await start();
    for (const type of ["text/plain", "application/json", `${UPLOAD_CONTENT_TYPE}; charset=utf-8`, "multipart/form-data"]) {
      const headers = { ...studentHeaders(STUDENT_A), "Content-Type": type };
      expectError(await call("POST", "action=upload", headers, fakeEnvelope()), "BAD_REQUEST");
    }
    expect(diskFiles()).toEqual([]);
  });
});

describe("upload: the envelope", () => {
  it("an unknown magic is rejected", async () => {
    await start();
    const envelope = fakeEnvelope();
    envelope.write("XXXX", 0, "ascii");
    expectError(await upload(STUDENT_A, envelope), "BAD_MAGIC");
    const lower = fakeEnvelope();
    lower.write(ENVELOPE_MAGIC.toLowerCase(), 0, "ascii");
    expectError(await upload(STUDENT_A, lower), "BAD_MAGIC");
    expect(diskFiles()).toEqual([]);
  });

  it("an unknown version is rejected, higher or lower", async () => {
    await start();
    for (const version of [ENVELOPE_VERSION + 1, ENVELOPE_VERSION - 1, 255]) {
      const envelope = fakeEnvelope();
      envelope[ENVELOPE_MAGIC.length] = version;
      expectError(await upload(STUDENT_A, envelope), "BAD_VERSION");
    }
    expect(diskFiles()).toEqual([]);
  });

  it("an envelope shorter than the smallest valid one is rejected", async () => {
    await start();
    for (const size of [0, ENVELOPE_MAGIC.length, ENVELOPE_MAGIC.length + 1, MIN_ENVELOPE_BYTES - 1]) {
      expectError(await upload(STUDENT_A, fakeEnvelope(MIN_ENVELOPE_BYTES).subarray(0, size)), "TRUNCATED");
    }
    expectOk(await upload(STUDENT_A, fakeEnvelope(MIN_ENVELOPE_BYTES)));
  });

  it("the seal is checked before the envelope, and revocation before size", async () => {
    await start({ maxEnvelopeBytes: 1000 });
    const badMagic = fakeEnvelope();
    badMagic.write("XXXX", 0, "ascii");
    const headers = { ...studentHeaders(STUDENT_A), [HEADER_SEAL]: seals[STUDENT_B] };
    expectError(await call("POST", "action=upload", headers, badMagic), "FORBIDDEN");
    expectError(await upload(STUDENT_REVOKED, fakeEnvelope(1001)), "REVOKED");
  });
});

describe("upload: the three limits", () => {
  it("size: an envelope over the real limit is rejected, and one at the limit is accepted", async () => {
    await start();
    expectError(await upload(STUDENT_A, fakeEnvelope(MAX_ENVELOPE_BYTES + 1)), "TOO_LARGE");
    expect(diskFiles()).toEqual([]);
    expectOk(await upload(STUDENT_A, fakeEnvelope(MAX_ENVELOPE_BYTES)));
    const items = await listItems();
    expect(items).toHaveLength(1);
    expect(items[0].bytes).toBe(MAX_ENVELOPE_BYTES);
  }, 60_000);

  it("size: a body sent in chunks with no declared length is cut at the limit too", async () => {
    await start({ maxEnvelopeBytes: 1000 });
    const envelope = fakeEnvelope(1001);
    const chunks = [envelope.subarray(0, 400), envelope.subarray(400, 800), envelope.subarray(800)];
    expectError(await raw("POST", `${ENDPOINT_PATH}?action=upload`, studentHeaders(STUDENT_A), chunks), "TOO_LARGE");
    expect(diskFiles()).toEqual([]);
    const atLimit = fakeEnvelope(1000);
    const okChunks = [atLimit.subarray(0, 400), atLimit.subarray(400)];
    expectOk(await raw("POST", `${ENDPOINT_PATH}?action=upload`, studentHeaders(STUDENT_A), okChunks));
  });

  it("pending: the real per-student limit is enforced, per student, and frees up after a delete", async () => {
    await start();
    for (let i = 0; i < MAX_PENDING_PER_STUDENT; i++) {
      expectOk(await upload(STUDENT_A, fakeEnvelope(), `up_${i}`));
    }
    expectError(await upload(STUDENT_A, fakeEnvelope(), "up_over"), "TOO_MANY_PENDING");
    expectOk(await upload(STUDENT_B));

    const items = await listItems();
    expect(items.filter((item) => item.studentId === STUDENT_A)).toHaveLength(MAX_PENDING_PER_STUDENT);
    const one = items.find((item) => item.studentId === STUDENT_A);
    expectOk(await call("POST", `action=delete&name=${one.name}`, sheikhHeaders()));
    expectOk(await upload(STUDENT_A, fakeEnvelope(), "up_again"));
    expectError(await upload(STUDENT_A, fakeEnvelope(), "up_over2"), "TOO_MANY_PENDING");
  }, 60_000);

  it("total: uploads up to the total are accepted, one byte over is rejected, and a delete frees room", async () => {
    await start({ maxTotalBytes: 3 * MIN_ENVELOPE_BYTES });
    expectOk(await upload(STUDENT_A, fakeEnvelope(), "up_1"));
    expectOk(await upload(STUDENT_B, fakeEnvelope(), "up_2"));
    expectError(await upload(STUDENT_A, fakeEnvelope(MIN_ENVELOPE_BYTES + 1), "up_3"), "STORAGE_FULL");
    expectOk(await upload(STUDENT_A, fakeEnvelope(), "up_3"));
    expectError(await upload(STUDENT_B, fakeEnvelope(), "up_4"), "STORAGE_FULL");
    expect(diskFiles()).toHaveLength(6);

    const items = await listItems();
    expectOk(await call("POST", `action=delete&name=${items[0].name}`, sheikhHeaders()));
    expectOk(await upload(STUDENT_B, fakeEnvelope(), "up_4"));
  });
});

describe("upload: what lands on disk", () => {
  it("the server picks a random file name and takes none from the student", async () => {
    await start();
    const headers = {
      ...studentHeaders(STUDENT_A, "up_chosen_by_student"),
      "X-Siraj-Name": "evil",
      "X-File-Name": "evil.srje",
      "Content-Disposition": 'attachment; filename="evil.srje"',
    };
    expectOk(await call("POST", "action=upload&name=evil&filename=evil.srje", headers, fakeEnvelope()));
    expectOk(await call("POST", `action=upload&name=${"a".repeat(32)}`, studentHeaders(STUDENT_A, "up_2"), fakeEnvelope()));

    const items = await listItems();
    expect(items).toHaveLength(2);
    for (const item of items) expect(item.name).toMatch(STORED_NAME_PATTERN);
    expect(items[0].name).not.toBe(items[1].name);
    expect(items.map((item) => item.name)).not.toContain("a".repeat(32));

    const files = diskFiles();
    expect(files).toEqual(items.flatMap((item) => [`${item.name}.json`, `${item.name}.srje`]).sort());
    for (const file of files) {
      expect(file.includes("evil")).toBe(false);
      expect(file.includes("up_")).toBe(false);
      expect(file.includes(STUDENT_A)).toBe(false);
    }
  });

  it("what is saved is the encrypted envelope exactly as it arrived", async () => {
    await start(undefined, () => new Date("2026-01-02T03:04:05.678Z"));
    const audio = globalThis.crypto.getRandomValues(new Uint8Array(2048));
    const binding = { studentId: STUDENT_A, uploadId: "up_real_1" };
    const envelope = Buffer.from(await sealEnvelope(audio, sheikhKeys.publicKey, binding));
    expectOk(await upload(STUDENT_A, envelope, binding.uploadId));

    const items = await listItems();
    expect(items).toEqual([
      { name: items[0].name, studentId: STUDENT_A, uploadId: "up_real_1", bytes: envelope.length, receivedAt: "2026-01-02T03:04:05Z" },
    ]);
    const name = items[0].name;
    expect(diskFiles()).toEqual([`${name}.json`, `${name}.srje`]);

    const onDisk = fs.readFileSync(path.join(dataDir, `${name}.srje`));
    expect(onDisk.equals(envelope)).toBe(true);
    expect(onDisk.indexOf(Buffer.from(audio))).toBe(-1);
    expect(fs.statSync(path.join(dataDir, `${name}.srje`)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(dataDir, `${name}.json`)).mode & 0o777).toBe(0o600);
    const meta = JSON.parse(fs.readFileSync(path.join(dataDir, `${name}.json`), "utf8"));
    expect(meta).toEqual({ studentId: STUDENT_A, uploadId: "up_real_1", bytes: envelope.length, receivedAt: "2026-01-02T03:04:05Z" });

    const fetched = await call("GET", `action=fetch&name=${name}`, sheikhHeaders());
    expect(fetched.status).toBe(200);
    expect(fetched.headers["content-type"]).toBe(UPLOAD_CONTENT_TYPE);
    expect(fetched.headers["cache-control"]).toBe("no-store");
    expect(fetched.bytes.equals(envelope)).toBe(true);
    const opened = await openEnvelope(fetched.bytes, sheikhKeys.privateKey, { studentId: items[0].studentId, uploadId: items[0].uploadId });
    expect(Buffer.from(opened).equals(Buffer.from(audio))).toBe(true);
  });
});

describe("sheikh requests", () => {
  it("list, fetch and delete work with the sheikh secret", async () => {
    await start();
    const envelope = fakeEnvelope(1000);
    expectOk(await upload(STUDENT_A, envelope));
    const items = await listItems();
    expect(items).toHaveLength(1);
    const name = items[0].name;

    const fetched = await call("GET", `action=fetch&name=${name}`, sheikhHeaders());
    expect(fetched.bytes.equals(envelope)).toBe(true);

    expectOk(await call("POST", `action=delete&name=${name}`, sheikhHeaders()));
    expect(await listItems()).toEqual([]);
    expect(diskFiles()).toEqual([]);
    expectError(await call("GET", `action=fetch&name=${name}`, sheikhHeaders()), "NOT_FOUND");
    expectError(await call("POST", `action=delete&name=${name}`, sheikhHeaders()), "NOT_FOUND");
  });

  it("they are rejected with no secret, a wrong secret, the seal secret, or a student's seal", async () => {
    await start();
    expectOk(await upload(STUDENT_A));
    const name = (await listItems())[0].name;
    const alteredSecret = (sheikhSecret[0] === "A" ? "B" : "A") + sheikhSecret.slice(1);
    const attempts: Record<string, string>[] = [
      {},
      { [HEADER_SHEIKH]: "" },
      { [HEADER_SHEIKH]: otherSheikhSecret },
      { [HEADER_SHEIKH]: alteredSecret },
      { [HEADER_SHEIKH]: sheikhSecret + "A" },
      { [HEADER_SHEIKH]: sheikhSecret.slice(0, -1) },
      { [HEADER_SHEIKH]: sealSecret },
      { [HEADER_SHEIKH]: seals[STUDENT_A] },
      { [HEADER_STUDENT]: STUDENT_A, [HEADER_SEAL]: seals[STUDENT_A] },
      { [HEADER_STUDENT]: STUDENT_A, [HEADER_SEAL]: seals[STUDENT_A], [HEADER_UPLOAD]: "up_0001" },
      { [HEADER_STUDENT]: STUDENT_A, [HEADER_SEAL]: seals[STUDENT_A], [HEADER_SHEIKH]: seals[STUDENT_A] },
    ];
    for (const headers of attempts) {
      expectError(await call("GET", "action=list", headers), "FORBIDDEN");
      expectError(await call("GET", `action=fetch&name=${name}`, headers), "FORBIDDEN");
      expectError(await call("POST", `action=delete&name=${name}`, headers), "FORBIDDEN");
    }
    expect(diskFiles()).toEqual([`${name}.json`, `${name}.srje`]);
  });

  it("the secret in the address instead of the header is not accepted", async () => {
    await start();
    expectError(await call("GET", `action=list&sheikh=${sheikhSecret}&${HEADER_SHEIKH}=${sheikhSecret}`), "FORBIDDEN");
  });
});

describe("the student cannot read", () => {
  it("a student reads neither another's upload nor their own", async () => {
    await start();
    const mine = fakeEnvelope(900);
    expectOk(await upload(STUDENT_A, mine, "up_mine"));
    expectOk(await upload(STUDENT_B, fakeEnvelope(900), "up_theirs"));
    const items = await listItems();
    const asStudentA = studentHeaders(STUDENT_A, "up_mine");

    expectError(await call("GET", "action=list", asStudentA), "FORBIDDEN");
    for (const item of items) {
      const reply = await call("GET", `action=fetch&name=${item.name}`, asStudentA);
      expectError(reply, "FORBIDDEN");
      expect(reply.bytes.includes(mine.subarray(8, 64))).toBe(false);
      expectError(await call("POST", `action=delete&name=${item.name}`, asStudentA), "FORBIDDEN");
    }
    expect(diskFiles()).toHaveLength(4);
  });

  it("there is no other request a student could read through", async () => {
    await start();
    expectOk(await upload(STUDENT_A));
    const asStudentA = studentHeaders(STUDENT_A);
    for (const action of ["read", "get", "download", "mine", "status", "LIST", "Fetch", "toString", "constructor", "__proto__", ""]) {
      expectError(await call("GET", `action=${action}`, asStudentA), "BAD_REQUEST");
      expectError(await call("POST", `action=${action}`, asStudentA, fakeEnvelope()), "BAD_REQUEST");
    }
    expectError(await call("GET", "", asStudentA), "BAD_REQUEST");
    expectError(await call("GET", "action=upload", asStudentA), "METHOD_NOT_ALLOWED");
  });

  it("each request accepts its own method only", async () => {
    await start();
    expectOk(await upload(STUDENT_A));
    const name = (await listItems())[0].name;
    expectError(await call("PUT", "action=upload", studentHeaders(STUDENT_A), fakeEnvelope()), "METHOD_NOT_ALLOWED");
    expectError(await call("POST", "action=list", sheikhHeaders()), "METHOD_NOT_ALLOWED");
    expectError(await call("POST", `action=fetch&name=${name}`, sheikhHeaders()), "METHOD_NOT_ALLOWED");
    expectError(await call("GET", `action=delete&name=${name}`, sheikhHeaders()), "METHOD_NOT_ALLOWED");
    expectError(await call("DELETE", `action=delete&name=${name}`, sheikhHeaders()), "METHOD_NOT_ALLOWED");
    expect(diskFiles()).toHaveLength(2);
  });
});

describe("leaving the data folder", () => {
  it("a name with ../, an absolute path, or anything outside the pattern is rejected", async () => {
    await start();
    expectOk(await upload(STUDENT_A));
    const name = (await listItems())[0].name;

    // ملف خارج مجلد الأغلفة، باسم على النمط، ليثبت أن الخروج إليه ممتنع
    const outsideName = "0123456789abcdef0123456789abcdef";
    const outside = path.join(tmpDir, `${outsideName}.srje`);
    fs.writeFileSync(outside, "outside the data folder");

    const badNames = [
      `../${outsideName}`,
      `..%2F${outsideName}`,
      `%2E%2E%2F${outsideName}`,
      `..\\${outsideName}`,
      "../../etc/passwd",
      "..%2F..%2Fetc%2Fpasswd",
      "/etc/passwd",
      "%2Fetc%2Fpasswd",
      outside,
      encodeURIComponent(outside),
      `${name}.srje`,
      `${name}/../${name}`,
      `${name}%00`,
      `${name}%0A`,
      `./${name}`,
      name.toUpperCase(),
      name.slice(1),
      `${name}0`,
      ".",
      "..",
      "",
    ];
    for (const bad of badNames) {
      expectError(await call("GET", `action=fetch&name=${bad}`, sheikhHeaders()), "BAD_NAME");
      expectError(await call("POST", `action=delete&name=${bad}`, sheikhHeaders()), "BAD_NAME");
    }
    expectError(await call("GET", "action=fetch", sheikhHeaders()), "BAD_NAME");
    expectError(await call("POST", "action=delete", sheikhHeaders()), "BAD_NAME");
    expectError(await call("GET", `action=fetch&name[]=${name}`, sheikhHeaders()), "BAD_NAME");
    // إن تكرر المعامل فالمعتبر آخره
    expectError(await call("GET", `action=fetch&name=${name}&name=../${outsideName}`, sheikhHeaders()), "BAD_NAME");

    // اسم على النمط لملف موجود خارج المجلد فقط: غير موجود
    expectError(await call("GET", `action=fetch&name=${outsideName}`, sheikhHeaders()), "NOT_FOUND");
    expectError(await call("POST", `action=delete&name=${outsideName}`, sheikhHeaders()), "NOT_FOUND");

    expect(fs.readFileSync(outside, "utf8")).toBe("outside the data folder");
    expect(diskFiles()).toEqual([`${name}.json`, `${name}.srje`]);
  });

  it("any path but the exact endpoint is rejected, with no normalization", async () => {
    await start();
    const query = "?action=list";
    for (const rawPath of [
      "/",
      `/..${ENDPOINT_PATH}${query}`,
      `/x/..${ENDPOINT_PATH}${query}`,
      `/${ENDPOINT_PATH}${query}`,
      `${ENDPOINT_PATH}/${query}`,
      `${ENDPOINT_PATH.toUpperCase()}${query}`,
      `${ENDPOINT_PATH}%3Faction=list`,
      "/etc/passwd",
      "/../../etc/passwd",
      `/data/x.srje${query}`,
    ]) {
      expectError(await raw("GET", rawPath, sheikhHeaders()), "NOT_FOUND");
    }
    const exact = await raw("GET", `${ENDPOINT_PATH}${query}`, sheikhHeaders());
    expect(exact.status).toBe(200);
    expect(exact.json).toEqual({ ok: true, items: [] });
  });

  it("a symbolic link planted in the data folder is not served or deleted", async () => {
    await start();
    const secretFile = path.join(tmpDir, "outside.txt");
    fs.writeFileSync(secretFile, "outside the data folder");
    const linkName = "fedcba9876543210fedcba9876543210";
    fs.symlinkSync(secretFile, path.join(dataDir, `${linkName}.srje`));
    expectError(await call("GET", `action=fetch&name=${linkName}`, sheikhHeaders()), "NOT_FOUND");
    expectError(await call("POST", `action=delete&name=${linkName}`, sheikhHeaders()), "NOT_FOUND");
    expect(fs.readFileSync(secretFile, "utf8")).toBe("outside the data folder");
  });
});

// كل عطل هنا يُحدَث عمدًا بعمليات ملفات تفشل في موضعها
describe("failures in the middle of saving or deleting", () => {
  let errorSpy: MockInstance;
  beforeEach(() => {
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  const writeNormally = (file: string, data: Buffer) => fs.writeFileSync(file, data, { flag: "wx", mode: 0o600 });

  // يكتب نصف البيانات ثم يفشل، كما لو امتلأ القرص في منتصف الكتابة
  const halfThenFail = (suffix: string) => (file: string, data: Buffer) => {
    if (!file.endsWith(suffix)) return writeNormally(file, data);
    fs.writeFileSync(file, data.subarray(0, Math.floor(data.length / 2)), { flag: "wx", mode: 0o600 });
    throw new Error("disk full (test)");
  };

  // بعد العطل: خادم سليم على المجلد نفسه، بحدّين لا يسعان إلا رفعًا واحدًا.
  // فإن قُبل الرفع فالعطل لم يأخذ شيئًا من حد المجموع ولا من حد الطالب
  async function limitsAreUntouched(): Promise<void> {
    await start({ maxTotalBytes: MIN_ENVELOPE_BYTES, maxPendingPerStudent: 1 });
    expectOk(await upload(STUDENT_A, fakeEnvelope(MIN_ENVELOPE_BYTES), "up_after"));
    const items = await listItems();
    expect(items.map((item) => item.uploadId)).toEqual(["up_after"]);
    expect(diskFiles()).toEqual([`${items[0].name}.json`, `${items[0].name}.srje`]);
  }

  it("an envelope write that fails half way leaves no .part file, and takes nothing from the limits", async () => {
    await start(undefined, undefined, { fileOps: { writePart: halfThenFail(".srje.part") } });
    expectError(await upload(STUDENT_A), "SERVER_ERROR");
    expect(diskFiles()).toEqual([]);
    await limitsAreUntouched();
  });

  it("a meta write that fails half way removes the envelope too, so no orphan is left", async () => {
    await start(undefined, undefined, { fileOps: { writePart: halfThenFail(".json.part") } });
    expectError(await upload(STUDENT_A), "SERVER_ERROR");
    expect(diskFiles()).toEqual([]);
    await limitsAreUntouched();
  });

  it("a rename that fails removes its .part file", async () => {
    await start(undefined, undefined, {
      fileOps: {
        rename: (from, to) => {
          if (to.endsWith(".srje")) throw new Error("rename refused (test)");
          fs.renameSync(from, to);
        },
      },
    });
    expectError(await upload(STUDENT_A), "SERVER_ERROR");
    expect(diskFiles()).toEqual([]);
    await limitsAreUntouched();
  });

  it("if removing the .part fails too, the original error stands, and the leftover is swept an hour later", async () => {
    await start(undefined, undefined, {
      fileOps: {
        writePart: halfThenFail(".srje.part"),
        unlink: () => {
          throw new Error("unlink refused (test)");
        },
      },
    });
    expectError(await upload(STUDENT_A), "SERVER_ERROR");
    const left = diskFiles();
    expect(left).toHaveLength(1);
    expect(left[0].endsWith(".srje.part")).toBe(true);

    // قبل مضي الساعة يبقى
    await start(undefined, () => new Date(Date.now() + (LEFTOVER_MAX_AGE_SECONDS - 60) * 1000));
    expectOk(await upload(STUDENT_A, fakeEnvelope(), "up_soon"));
    expect(diskFiles()).toContain(left[0]);

    // بعدها يُمسح عند أول رفع
    await start(undefined, () => new Date(Date.now() + (LEFTOVER_MAX_AGE_SECONDS + 60) * 1000));
    expectOk(await upload(STUDENT_A, fakeEnvelope(), "up_later"));
    expect(diskFiles()).not.toContain(left[0]);
    expect(diskFiles()).toHaveLength(4);
  });

  it("a delete that fails on the envelope keeps it listed, and a second delete finishes it", async () => {
    let failOnce = true;
    await start(undefined, undefined, {
      fileOps: {
        unlink: (file) => {
          if (failOnce && file.endsWith(".srje")) {
            failOnce = false;
            throw new Error("unlink refused (test)");
          }
          fs.unlinkSync(file);
        },
      },
    });
    expectOk(await upload(STUDENT_A));
    const [item] = await listItems();
    expectError(await call("POST", `action=delete&name=${item.name}`, sheikhHeaders()), "SERVER_ERROR");
    expect((await listItems()).map((one) => one.name)).toEqual([item.name]);
    expectOk(await call("POST", `action=delete&name=${item.name}`, sheikhHeaders()));
    expect(await listItems()).toEqual([]);
    expect(diskFiles()).toEqual([]);
  });

  it("a delete that fails on the meta file leaves a meta alone, which is neither listed nor counted", async () => {
    let failOnce = true;
    await start(undefined, undefined, {
      fileOps: {
        unlink: (file) => {
          if (failOnce && file.endsWith(".json")) {
            failOnce = false;
            throw new Error("unlink refused (test)");
          }
          fs.unlinkSync(file);
        },
      },
    });
    expectOk(await upload(STUDENT_A));
    const [item] = await listItems();
    expectError(await call("POST", `action=delete&name=${item.name}`, sheikhHeaders()), "SERVER_ERROR");
    expect(await listItems()).toEqual([]);
    expect(diskFiles()).toEqual([`${item.name}.json`]);
    await start({ maxTotalBytes: MIN_ENVELOPE_BYTES, maxPendingPerStudent: 1 });
    expectOk(await upload(STUDENT_A, fakeEnvelope(MIN_ENVELOPE_BYTES), "up_after"));
    expect((await listItems()).map((one) => one.uploadId)).toEqual(["up_after"]);
  });

  it("an upload cut before its end saves nothing, and the request does not hang", async () => {
    await start();
    const envelope = fakeEnvelope(1000);
    const head = [
      `POST ${ENDPOINT_PATH}?action=upload HTTP/1.1`,
      `Host: ${LISTEN_HOST}:${port}`,
      ...Object.entries(studentHeaders(STUDENT_A)).map(([key, value]) => `${key}: ${value}`),
      `Content-Length: ${envelope.length}`,
      "",
      "",
    ].join("\r\n");
    await new Promise<void>((resolve, reject) => {
      const socket = net.connect(port, LISTEN_HOST, () => {
        socket.write(head);
        socket.write(envelope.subarray(0, 500), () => {
          socket.destroy();
          resolve();
        });
      });
      socket.on("error", reject);
    });
    // الطلب انتهى بخطأ سُجّل في الطرفية، ولم يبق معلّقًا
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalledWith(expect.stringMatching(/^istiqbal: /)));
    expect(diskFiles()).toEqual([]);
    await limitsAreUntouched();
  });
});

describe("leftovers", () => {
  const nameOf = (hex: string) => hex.repeat(32);

  function put(file: string, bytes: Buffer, ageSeconds: number): void {
    const full = path.join(dataDir, file);
    fs.writeFileSync(full, bytes, { mode: 0o600 });
    const time = new Date(Date.now() - ageSeconds * 1000);
    fs.utimesSync(full, time, time);
  }

  const old = LEFTOVER_MAX_AGE_SECONDS + 60;
  const young = LEFTOVER_MAX_AGE_SECONDS - 60;

  it("leftovers older than an hour are removed at the next upload, and the rest is kept", async () => {
    fs.mkdirSync(dataDir, { recursive: true });
    put(`${nameOf("a")}.srje.part`, fakeEnvelope(100), old);
    put(`${nameOf("b")}.json.part`, Buffer.from("{"), old);
    put(`${nameOf("c")}.srje`, fakeEnvelope(), old);
    put(`${nameOf("d")}.srje`, fakeEnvelope(), young);
    put(`${nameOf("e")}.srje.part`, fakeEnvelope(100), young);
    put(`${nameOf("f")}.srje`, fakeEnvelope(), old);
    const meta = { studentId: STUDENT_B, uploadId: "up_old", bytes: MIN_ENVELOPE_BYTES, receivedAt: "2026-01-01T00:00:00Z" };
    put(`${nameOf("f")}.json`, Buffer.from(`${JSON.stringify(meta)}\n`), old);
    put("notes.srje.part", Buffer.from("not on the pattern"), old);

    // قبل المسح: ثلاثة أغلفة تُحسب، ومعها الجديد أربعة. والحد ثلاثة، فلا يُقبل الرفع إلا إن مُسح اليتيم القديم
    await start({ maxTotalBytes: 3 * MIN_ENVELOPE_BYTES });
    expectOk(await upload(STUDENT_A, fakeEnvelope(), "up_new"));

    const files = diskFiles();
    for (const gone of [`${nameOf("a")}.srje.part`, `${nameOf("b")}.json.part`, `${nameOf("c")}.srje`]) {
      expect(files, gone).not.toContain(gone);
    }
    for (const kept of [`${nameOf("d")}.srje`, `${nameOf("e")}.srje.part`, `${nameOf("f")}.srje`, `${nameOf("f")}.json`, "notes.srje.part"]) {
      expect(files, kept).toContain(kept);
    }
    const items = await listItems();
    expect(items.map((item) => item.uploadId).sort()).toEqual(["up_new", "up_old"]);
  });

  it("a leftover that cannot be removed is logged and does not block the upload", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      put(`${nameOf("a")}.srje.part`, fakeEnvelope(100), old);
      await start(undefined, undefined, {
        fileOps: {
          unlink: () => {
            throw new Error("unlink refused (test)");
          },
        },
      });
      expectOk(await upload(STUDENT_A));
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("could not remove leftover"));
      expect(diskFiles()).toContain(`${nameOf("a")}.srje.part`);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
