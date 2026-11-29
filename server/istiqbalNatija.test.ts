import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ENDPOINT_PATH,
  HEADER_RESULTS,
  HEADER_SEAL,
  HEADER_SHEIKH,
  HEADER_STUDENT,
  HEADER_UPLOAD,
  MAX_REVOKED_LIST_BYTES,
  RESULTS_FILE_BYTES,
  RESULTS_FILE_SUFFIX,
  RESULTS_MAGIC,
  RESULTS_VERSION,
  UPLOAD_CONTENT_TYPE,
} from "../shared/istiqbalConst";
import { encodeRevokedList } from "../shared/mulghun";
import { openResults, RESULTS_CAPACITY_BYTES, resultsName, sealResults } from "../shared/natija";
import { buildResultsContent } from "../shared/natijaMuhtawa";
import { computeSeal, generateSecret } from "../shared/rabitKhass";
import { createReceiver, defaultRevokedFile, listenLocal, LISTEN_HOST, type ReceiverLimits } from "./istiqbalTajribi";

// ملفات النتائج على المستقبِل التجريبي. الأسرار في الذاكرة، والملفات في مجلد مؤقت يُمسح بعد كل اختبار
const sealSecret = generateSecret();
const sheikhSecret = generateSecret();

let tmpDir: string;
let dataDir: string;
let resultsDir: string;
let server: http.Server;
let base: string;

// قائمة الملغَين كما يرفعها السحب. فارغة في كل اختبار إلا ما يغيّرها
const revokedFile = () => defaultRevokedFile(dataDir);
const revokedBody = (ids: string[], resultsNames: string[]) => Buffer.from(encodeRevokedList({ ids, resultsNames }));

async function start(limits?: Partial<ReceiverLimits>): Promise<void> {
  fs.writeFileSync(revokedFile(), revokedBody([], []));
  server = createReceiver({ dataDir, resultsDir, sealSecret, sheikhSecret, limits });
  base = `http://${LISTEN_HOST}:${await listenLocal(server, 0)}`;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-natija-"));
  dataDir = path.join(tmpDir, "data");
  resultsDir = path.join(tmpDir, "natija");
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

type Reply = { status: number; bytes: Buffer; json: any; headers: Headers };

async function call(method: string, action: string, headers: Record<string, string>, body?: Buffer): Promise<Reply> {
  const response = await fetch(`${base}${ENDPOINT_PATH}?action=${action}`, { method, headers, body });
  const bytes = Buffer.from(await response.arrayBuffer());
  let json: any;
  try {
    json = JSON.parse(bytes.toString("utf8"));
  } catch {
    json = undefined;
  }
  return { status: response.status, bytes, json, headers: response.headers };
}

const nameOf = (n: number) => n.toString(16).padStart(64, "0");

function fakeResults(fill = 7): Buffer {
  const file = Buffer.alloc(RESULTS_FILE_BYTES, fill);
  file.write(RESULTS_MAGIC, 0, "ascii");
  file[RESULTS_MAGIC.length] = RESULTS_VERSION;
  return file;
}

const put = (name: string, body: Buffer, secret = sheikhSecret) =>
  call("POST", "results_put", { [HEADER_SHEIKH]: secret, [HEADER_RESULTS]: name, "Content-Type": UPLOAD_CONTENT_TYPE }, body);
const get = (name: string) => call("GET", "results_get", { [HEADER_RESULTS]: name });
const remove = (name: string, secret = sheikhSecret) => call("POST", "results_delete", { [HEADER_SHEIKH]: secret, [HEADER_RESULTS]: name });

describe("results files on the test receiver", () => {
  it("the sheikh puts a sealed file, anyone gets it by the derived name, and it opens with the student's secret only", async () => {
    await start();
    const secret = generateSecret();
    const sealed = await sealResults(buildResultsContent([], new Date(), RESULTS_CAPACITY_BYTES), secret);
    expect((await put(sealed.name, Buffer.from(sealed.file))).json).toEqual({ ok: true });
    const reply = await get(await resultsName(secret));
    expect(reply.status).toBe(200);
    expect(reply.headers.get("content-type")).toBe(UPLOAD_CONTENT_TYPE);
    expect(reply.headers.get("cache-control")).toBe("no-store");
    expect(reply.headers.get("access-control-allow-origin")).toBeNull();
    expect(reply.bytes.equals(Buffer.from(sealed.file))).toBe(true);
    expect((await openResults(reply.bytes, secret)).items).toEqual([]);
    await expect(openResults(reply.bytes, generateSecret())).rejects.toMatchObject({ code: "DECRYPT_FAILED" });
    // على القرص في مجلد النتائج وحده، باسمه، ولا يظهر في عرض الأغلفة
    expect(fs.readdirSync(resultsDir)).toEqual([`${sealed.name}${RESULTS_FILE_SUFFIX}`]);
    const list = await call("GET", "list", { [HEADER_SHEIKH]: sheikhSecret });
    expect(list.json).toEqual({ ok: true, items: [] });
  });

  it("a second put replaces the first", async () => {
    await start();
    await put(nameOf(1), fakeResults(1));
    await put(nameOf(1), fakeResults(2));
    expect((await get(nameOf(1))).bytes.equals(fakeResults(2))).toBe(true);
    expect(fs.readdirSync(resultsDir)).toHaveLength(1);
  });

  it("get: a missing or malformed name is BAD_NAME, an unknown one NOT_FOUND", async () => {
    await start();
    expect((await call("GET", "results_get", {})).json.error).toBe("BAD_NAME");
    for (const bad of ["abc", "A".repeat(64), `${nameOf(1)}0`, "../".padEnd(64, "a")]) {
      expect((await get(bad)).json.error, bad).toBe("BAD_NAME");
    }
    expect((await get(nameOf(9))).status).toBe(404);
    expect((await call("POST", "results_get", { [HEADER_RESULTS]: nameOf(1) })).json.error).toBe("METHOD_NOT_ALLOWED");
  });

  it("put and delete need the sheikh secret; a student's seal does not open them", async () => {
    await start();
    expect((await put(nameOf(1), fakeResults(), generateSecret())).json.error).toBe("FORBIDDEN");
    const student = { [HEADER_STUDENT]: "t_a", [HEADER_SEAL]: await computeSeal(sealSecret, "t_a") };
    expect((await call("POST", "results_put", { ...student, [HEADER_RESULTS]: nameOf(1), "Content-Type": UPLOAD_CONTENT_TYPE }, fakeResults())).json.error).toBe("FORBIDDEN");
    expect((await remove(nameOf(1), generateSecret())).json.error).toBe("FORBIDDEN");
    expect(fs.readdirSync(resultsDir)).toEqual([]);
  });

  it("put checks the name, the type, the magic, the version and the exact size, in that order", async () => {
    await start();
    expect((await put("abc", fakeResults())).json.error).toBe("BAD_NAME");
    expect((await call("POST", "results_put", { [HEADER_SHEIKH]: sheikhSecret, [HEADER_RESULTS]: nameOf(1), "Content-Type": "text/plain" }, fakeResults())).json.error).toBe("BAD_REQUEST");
    const badMagic = fakeResults();
    badMagic[0] = 0;
    expect((await put(nameOf(1), badMagic)).json.error).toBe("BAD_MAGIC");
    const badVersion = fakeResults();
    badVersion[RESULTS_MAGIC.length] = RESULTS_VERSION + 1;
    expect((await put(nameOf(1), badVersion)).json.error).toBe("BAD_VERSION");
    expect((await put(nameOf(1), fakeResults().subarray(0, RESULTS_FILE_BYTES - 1))).json.error).toBe("TRUNCATED");
    expect((await put(nameOf(1), Buffer.concat([fakeResults(), Buffer.alloc(1)]))).json.error).toBe("TOO_LARGE");
    expect(fs.readdirSync(resultsDir)).toEqual([]);
  });

  it("a new file past the file limit is STORAGE_FULL, and replacing an existing one still works", async () => {
    await start({ maxResultFiles: 2 });
    expect((await put(nameOf(1), fakeResults())).json.ok).toBe(true);
    expect((await put(nameOf(2), fakeResults())).json.ok).toBe(true);
    expect((await put(nameOf(3), fakeResults())).json.error).toBe("STORAGE_FULL");
    expect((await put(nameOf(2), fakeResults(3))).json.ok).toBe(true);
  });

  it("delete removes the file, and then it is not found", async () => {
    await start();
    await put(nameOf(1), fakeResults());
    expect((await remove(nameOf(1))).json).toEqual({ ok: true });
    expect((await get(nameOf(1))).status).toBe(404);
    expect((await remove(nameOf(1))).json.error).toBe("NOT_FOUND");
  });

  it("the default results folder is next to the envelope folder, not inside it", async () => {
    server = createReceiver({ dataDir, sealSecret, sheikhSecret });
    base = `http://${LISTEN_HOST}:${await listenLocal(server, 0)}`;
    await put(nameOf(1), fakeResults());
    expect(fs.readdirSync(`${dataDir}_natija`)).toEqual([`${nameOf(1)}${RESULTS_FILE_SUFFIX}`]);
    expect(fs.readdirSync(dataDir)).toEqual([]);
  });
});

const putRevoked = (body: Buffer, secret = sheikhSecret, type = UPLOAD_CONTENT_TYPE) =>
  call("POST", "revoked_put", { [HEADER_SHEIKH]: secret, "Content-Type": type }, body);
// رفع بختم صحيح وجسم ليس غلافًا: يصل إلى فحص العلامة إن لم يكن الطالب ملغى
const uploadAs = async (id: string) =>
  call("POST", "upload", { [HEADER_STUDENT]: id, [HEADER_SEAL]: await computeSeal(sealSecret, id), [HEADER_UPLOAD]: "up_1", "Content-Type": UPLOAD_CONTENT_TYPE }, Buffer.alloc(10));

describe("the revoked list on the test receiver (stage 8)", () => {
  it("get refuses a revoked student's results by name, though the file is there, and serves the others", async () => {
    await start();
    await put(nameOf(1), fakeResults(1));
    await put(nameOf(2), fakeResults(2));
    expect((await putRevoked(revokedBody(["t_gone"], [nameOf(1), nameOf(3)]))).json).toEqual({ ok: true });
    const refused = await get(nameOf(1));
    expect(refused.status).toBe(403);
    expect(refused.json).toEqual({ ok: false, error: "REVOKED" });
    expect(fs.existsSync(path.join(resultsDir, `${nameOf(1)}${RESULTS_FILE_SUFFIX}`))).toBe(true);
    expect((await get(nameOf(2))).bytes.equals(fakeResults(2))).toBe(true);
    // الملغى بلا ملف: REVOKED قبل NOT_FOUND
    expect((await get(nameOf(3))).json.error).toBe("REVOKED");
    expect((await get(nameOf(4))).json.error).toBe("NOT_FOUND");
  });

  it("get with no revoked list is NO_REVOKED_LIST, after the name check", async () => {
    await start();
    await put(nameOf(1), fakeResults());
    fs.rmSync(revokedFile());
    const reply = await get(nameOf(1));
    expect(reply.status).toBe(503);
    expect(reply.json).toEqual({ ok: false, error: "NO_REVOKED_LIST" });
    expect((await get("abc")).json.error).toBe("BAD_NAME");
  });

  it("a malformed list file on disk refuses get and upload, and discloses nothing to a wrong seal", async () => {
    await start();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      fs.writeFileSync(revokedFile(), "[]");
      expect((await get(nameOf(1))).json.error).toBe("SERVER_ERROR");
      expect((await uploadAs("t_a")).json.error).toBe("SERVER_ERROR");
      const wrongSeal = { [HEADER_STUDENT]: "t_a", [HEADER_SEAL]: await computeSeal(generateSecret(), "t_a"), [HEADER_UPLOAD]: "up_1", "Content-Type": UPLOAD_CONTENT_TYPE };
      expect((await call("POST", "upload", wrongSeal, Buffer.alloc(10))).json.error).toBe("FORBIDDEN");
    } finally {
      quiet.mockRestore();
    }
  });

  it("put needs the sheikh secret; a student's seal does not open it", async () => {
    await start();
    const before = fs.readFileSync(revokedFile());
    expect((await putRevoked(revokedBody(["t_a"], []), generateSecret())).json.error).toBe("FORBIDDEN");
    const student = { [HEADER_STUDENT]: "t_a", [HEADER_SEAL]: await computeSeal(sealSecret, "t_a"), "Content-Type": UPLOAD_CONTENT_TYPE };
    expect((await call("POST", "revoked_put", student, revokedBody(["t_a"], []))).json.error).toBe("FORBIDDEN");
    expect((await call("GET", "revoked_put", { [HEADER_SHEIKH]: sheikhSecret })).json.error).toBe("METHOD_NOT_ALLOWED");
    expect(fs.readFileSync(revokedFile()).equals(before)).toBe(true);
  });

  it("put checks the type, the size and the format, in that order, and a refused list leaves the previous one", async () => {
    await start();
    await putRevoked(revokedBody(["t_kept"], [nameOf(7)]));
    const before = fs.readFileSync(revokedFile());
    expect((await putRevoked(revokedBody([], []), sheikhSecret, "application/json")).json.error).toBe("BAD_REQUEST");
    expect((await putRevoked(Buffer.alloc(MAX_REVOKED_LIST_BYTES + 1, 0x20))).json.error).toBe("TOO_LARGE");
    const valid = '{"version":1,"ids":[],"resultsNames":[]}';
    const bad = [
      "[]",
      "{}",
      "not json",
      '{"version":2,"ids":[],"resultsNames":[]}',
      '{"version":"1","ids":[],"resultsNames":[]}',
      '{"version":1,"ids":[]}',
      '{"version":1,"ids":[],"resultsNames":[],"extra":1}',
      '{"version":1,"ids":{},"resultsNames":[]}',
      '{"version":1,"ids":["a.b"],"resultsNames":[]}',
      '{"version":1,"ids":["t_a","t_a"],"resultsNames":[]}',
      '{"version":1,"ids":[1],"resultsNames":[]}',
      `{"version":1,"ids":[],"resultsNames":["abc"]}`,
      `{"version":1,"ids":[],"resultsNames":["${nameOf(1)}","${nameOf(1)}"]}`,
    ].map((text) => Buffer.from(text, "utf8"));
    bad.push(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(valid, "utf8")]));
    bad.push(Buffer.from([0x7b, 0xff, 0x7d]));
    for (const body of bad) {
      const reply = await putRevoked(body);
      expect(reply.status, body.toString("utf8")).toBe(400);
      expect(reply.json.error, body.toString("utf8")).toBe("BAD_REVOKED_LIST");
    }
    expect(fs.readFileSync(revokedFile()).equals(before)).toBe(true);
  });

  it("a new list replaces the old one, and revocation takes effect for upload at once", async () => {
    await start();
    expect((await uploadAs("t_a")).json.error).toBe("BAD_MAGIC");
    const list = revokedBody(["t_a"], []);
    expect((await putRevoked(list)).json).toEqual({ ok: true });
    expect(fs.readFileSync(revokedFile()).equals(list)).toBe(true);
    expect((await uploadAs("t_a")).json.error).toBe("REVOKED");
    expect((await uploadAs("t_b")).json.error).toBe("BAD_MAGIC");
    expect((await putRevoked(revokedBody([], []))).json.ok).toBe(true);
    expect((await uploadAs("t_a")).json.error).toBe("BAD_MAGIC");
  });

  it("a temporary list left by a crash does not block the next put", async () => {
    await start();
    fs.writeFileSync(`${revokedFile()}.part`, "left");
    expect((await putRevoked(revokedBody(["t_a"], []))).json).toEqual({ ok: true });
    expect(fs.existsSync(`${revokedFile()}.part`)).toBe(false);
  });
});
