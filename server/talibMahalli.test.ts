import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BUNDLE_FILE, bundleTalib, ENTRY_FILE, surahChoices } from "../scripts/binaTalib";
import { AYAH_TEXTS_SURAHS, SURAH_LIST } from "../shared/ayahTexts";
import { parsePayload } from "../shared/hamula";
import { ENDPOINT_FILE, ENDPOINT_PATH, HEADER_SHEIKH } from "../shared/istiqbalConst";
import { encodeRevokedList } from "../shared/mulghun";
import { computeSeal, generateSecret } from "../shared/rabitKhass";
import {
  loadResults,
  loadSheikhKey,
  lockRecording,
  PUBLIC_KEY_PATH,
  PUBLIC_KEY_URL,
  RESULTS_PATH,
  type Student,
  UPLOAD_PATH,
  uploadEnvelope,
} from "../shared/safhatTalib";
import { exportPublicKeyPem, generateSheikhKeyPair, openEnvelope, publicKeyFingerprint } from "../shared/tashfir";
import { createReceiver, defaultRevokedFile, listenLocal, LISTEN_HOST } from "./istiqbalTajribi";
import { createLocalSite, MUSHAF_DIR, MUSHAF_PATH, mushafFiles, PAGE_PATH, servedFiles, TALIB_DIR } from "./talibMahalli";

// الأسرار والمفاتيح في الذاكرة، والمفتاح العام والأغلفة في مجلد مؤقت يُمسح في الآخر
let tmpDir: string;
let dataDir: string;
let publicKeyFile: string;
let keys: CryptoKeyPair;
let fingerprint: string;
let sheikhSecret: string;
let student: Student;
let site: http.Server;
let port: number;
let base: string;
// الموقع نفسه في مجلد فرعي، كما قد يكون على الاستضافة: خادم أمامه يقبل ما تحت المجلد وحده، ويسلّمه بلا المجلد
const SUBFOLDER = "/fi/majlad";
let proxy: http.Server;
let subBase: string;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-talib-"));
  dataDir = path.join(tmpDir, "data");
  publicKeyFile = path.join(tmpDir, "sheikh_public.spki.pem");
  keys = await generateSheikhKeyPair();
  fs.writeFileSync(publicKeyFile, await exportPublicKeyPem(keys.publicKey));
  fingerprint = await publicKeyFingerprint(keys.publicKey);
  const sealSecret = generateSecret();
  sheikhSecret = generateSecret();
  student = { studentId: "t_mahalli", seal: await computeSeal(sealSecret, "t_mahalli"), keyFingerprint: fingerprint };
  // قائمة ملغَين فارغة، كما يرفعها السحب قبل أن يُقبل أي رفع
  fs.writeFileSync(defaultRevokedFile(dataDir), encodeRevokedList({ ids: [], resultsNames: [] }));
  const receiver = createReceiver({ dataDir, sealSecret, sheikhSecret });
  site = createLocalSite({ receiver, talibDir: TALIB_DIR, publicKeyFile, mushafDir: MUSHAF_DIR });
  port = await listenLocal(site, 0);
  base = `http://${LISTEN_HOST}:${port}`;
  proxy = http.createServer((req, res) => {
    const url = req.url ?? "";
    if (!url.startsWith(`${SUBFOLDER}/`)) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("not found\n");
      return;
    }
    req.url = url.slice(SUBFOLDER.length);
    site.emit("request", req, res);
  });
  subBase = `http://${LISTEN_HOST}:${await listenLocal(proxy, 0)}${SUBFOLDER}`;
}, 120_000);

afterAll(async () => {
  proxy.closeAllConnections();
  await new Promise<void>((resolve) => proxy.close(() => resolve()));
  site.closeAllConnections();
  await new Promise<void>((resolve) => site.close(() => resolve()));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const atSite = (url: string, init: RequestInit) => fetch(`${base}${url}`, init);
// ما تطلبه الصفحة، يُحلّ من عنوانها في المجلد talib/ كما يحلّه المتصفح
const fromPage = (siteRoot: string) => (url: string, init: RequestInit) => fetch(new URL(url, `${siteRoot}${PAGE_PATH}index.html`), init);
const diskFiles = () => (fs.existsSync(dataDir) ? fs.readdirSync(dataDir).sort() : []);

// طلب خام: المسار يُرسل كما هو بلا تطبيع
function raw(method: string, rawPath: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: LISTEN_HOST, port, path: rawPath, method }, (response) => {
      const parts: Buffer[] = [];
      response.on("data", (chunk: Buffer) => parts.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts).toString("utf8") }));
    });
    request.on("error", reject);
    request.end();
  });
}

describe("the local site", () => {
  it("listens on 127.0.0.1 only", () => {
    const address = site.address();
    expect(typeof address === "object" && address !== null && address.address).toBe("127.0.0.1");
  });

  it("serves the page, its two files and the public key, fresh every time", async () => {
    expect(Object.keys(servedFiles(TALIB_DIR, publicKeyFile)).sort()).toEqual(
      [PAGE_PATH, `${PAGE_PATH}index.html`, `${PAGE_PATH}talib.css`, `${PAGE_PATH}talib.js`, PUBLIC_KEY_PATH].sort(),
    );
    for (const [url, type, file] of [
      [PAGE_PATH, "text/html; charset=utf-8", path.join(TALIB_DIR, "index.html")],
      [`${PAGE_PATH}talib.js`, "text/javascript; charset=utf-8", path.join(TALIB_DIR, "talib.js")],
      [`${PAGE_PATH}talib.css`, "text/css; charset=utf-8", path.join(TALIB_DIR, "talib.css")],
      [PUBLIC_KEY_PATH, "text/plain; charset=us-ascii", publicKeyFile],
    ]) {
      const reply = await raw("GET", url);
      expect(reply.status, url).toBe(200);
      expect(reply.headers["content-type"], url).toBe(type);
      expect(reply.headers["cache-control"], url).toBe("no-store");
      expect(reply.headers["referrer-policy"], url).toBe("no-referrer");
      expect(reply.body, url).toBe(fs.readFileSync(file, "utf8"));
    }
  });

  it("serves nothing else, with no normalization", async () => {
    for (const url of [
      "/",
      "/talib",
      "/talib/safha.ts",
      "/talib/../STATUS.md",
      "/talib/%74alib.js",
      "/talib//talib.js",
      "/TALIB/",
      `${PUBLIC_KEY_PATH}/`,
      "/package.json",
      "/sheikh_public.sha256.txt",
      "/../../etc/passwd",
    ]) {
      expect((await raw("GET", url)).status, url).toBe(404);
    }
    expect((await raw("POST", PAGE_PATH)).status).toBe(404);
    expect((await raw("POST", PUBLIC_KEY_PATH)).status).toBe(404);
  });
});

describe("the mushaf beside the page on the local site", () => {
  const mushafHtml = fs.readFileSync(path.join(MUSHAF_DIR, "index.html"), "utf8");
  const mushafApp = fs.readFileSync(path.join(MUSHAF_DIR, "app.js"), "utf8");

  it("serves the mushaf's files by their exact names, each from inside its folder", async () => {
    const files = mushafFiles(MUSHAF_DIR);
    for (const [url, served] of Object.entries(files)) {
      expect(url.startsWith(MUSHAF_PATH), url).toBe(true);
      expect(path.relative(MUSHAF_DIR, served.file).startsWith(".."), url).toBe(false);
    }
    for (const [url, type, file] of [
      [MUSHAF_PATH, "text/html; charset=utf-8", "index.html"],
      [`${MUSHAF_PATH}index.html`, "text/html; charset=utf-8", "index.html"],
      [`${MUSHAF_PATH}app.js`, "text/javascript; charset=utf-8", "app.js"],
      [`${MUSHAF_PATH}sw.js`, "text/javascript; charset=utf-8", "sw.js"],
      [`${MUSHAF_PATH}styles.css`, "text/css; charset=utf-8", "styles.css"],
      [`${MUSHAF_PATH}manifest.json`, "application/json; charset=utf-8", "manifest.json"],
    ]) {
      const reply = await raw("GET", url);
      expect(reply.status, url).toBe(200);
      expect(reply.headers["content-type"], url).toBe(type);
      expect(reply.body, url).toBe(fs.readFileSync(path.join(MUSHAF_DIR, file), "utf8"));
    }
  });

  it("serves nothing outside the mushaf's files, with no normalization", async () => {
    for (const url of ["/mushaf", "/MUSHAF/", "/mushaf//app.js", "/mushaf/%61pp.js", "/mushaf/../STATUS.md", "/mushaf/data/../app.js", "/mushaf/app.js/"]) {
      expect((await raw("GET", url)).status, url).toBe(404);
    }
    expect((await raw("POST", `${MUSHAF_PATH}index.html`)).status).toBe(404);
  });

  // الزرّان على العنوان النسبي نفسه، فيصلان إلى صفحة الطالب من مجلد المصحف هنا وعلى الاستضافة
  it("both «اقرأ على الشيخ» buttons open the student page beside the mushaf", () => {
    const reciteUrl = mushafApp.match(/^\s*RECITE_URL: '([^']*)',/m)?.[1];
    expect(reciteUrl).toBe("../talib/");
    for (const page of [`${base}${MUSHAF_PATH}index.html`, `${base}${MUSHAF_PATH}`, "https://example.invalid/sub/mushaf/index.html"]) {
      const opened = new URL(reciteUrl!, page);
      expect(opened.pathname, page).toBe(page.includes("/sub/") ? `/sub${PAGE_PATH}` : PAGE_PATH);
    }
    expect(mushafApp.match(/openRecite\(/g)).toHaveLength(2);
    expect(mushafHtml.match(/<button\b[^>]*\bid="rcBtn"[^>]*>([^<]*)<\/button>/)?.[1]).toBe("اقرأ على الشيخ");
    expect(mushafHtml.match(/<div id="rcSec" hidden>\s*<h4>([^<]*)<\/h4>/)?.[1]).toBe("تصحيح التلاوة عن بُعد");
  });
});

describe("end to end on the local site", () => {
  it("the key is fetched from the site, the recording is locked and uploaded, and the sheikh opens it", async () => {
    const sheikhKey = await loadSheikhKey(fromPage(base), PUBLIC_KEY_URL, fingerprint);
    const audio = globalThis.crypto.getRandomValues(new Uint8Array(3000));
    // آية واحدة لكل تسجيل (قرار عمر، 2026-11-17)
    const info = { surah: 1, fromAyah: 1, toAyah: 1, mimeType: "audio/mp4", recordedAt: "2026-11-17T12:00:00Z", consent: { textVersion: 1, granted: false, minor: false } };
    const locked = await lockRecording(audio, info, sheikhKey, student, SURAH_LIST);
    expect(await uploadEnvelope(fromPage(base), UPLOAD_PATH, student, locked)).toEqual({ ok: true });

    // على القرص الغلاف مقفلًا، لا الصوت
    const envelopes = diskFiles().filter((file) => file.endsWith(".srje"));
    expect(envelopes).toHaveLength(1);
    const onDisk = fs.readFileSync(path.join(dataDir, envelopes[0]));
    expect(onDisk.indexOf(Buffer.from(audio.subarray(0, 64)))).toBe(-1);

    // الشيخ يعرض ويجلب من الموقع نفسه، ويفك بمفتاحه
    const list = await (await atSite(`${ENDPOINT_PATH}?action=list`, { headers: { [HEADER_SHEIKH]: sheikhSecret } })).json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0]).toMatchObject({ studentId: student.studentId, uploadId: locked.uploadId });
    const fetched = new Uint8Array(
      await (await atSite(`${ENDPOINT_PATH}?action=fetch&name=${list.items[0].name}`, { headers: { [HEADER_SHEIKH]: sheikhSecret } })).arrayBuffer(),
    );
    const opened = parsePayload(await openEnvelope(fetched, keys.privateKey, { studentId: student.studentId, uploadId: locked.uploadId }));
    expect(opened.info).toEqual(info);
    expect(Buffer.from(opened.audio).equals(Buffer.from(audio))).toBe(true);
  });

  it("a link whose fingerprint differs from the key on the site gets no key, so nothing reaches the receiver", async () => {
    const before = diskFiles();
    const altered = (fingerprint[0] === "a" ? "b" : "a") + fingerprint.slice(1);
    await expect(loadSheikhKey(fromPage(base), PUBLIC_KEY_URL, altered)).rejects.toMatchObject({ code: "KEY_MISMATCH" });
    expect(diskFiles()).toEqual(before);
  });
});

describe("the page reaches the key and the receiver beside its folder, at the site's root or in a subfolder", () => {
  it("the page's addresses are relative to its folder, and the contract says so", () => {
    for (const root of ["https://example.invalid", `https://example.invalid${SUBFOLDER}`]) {
      for (const page of [`${root}${PAGE_PATH}`, `${root}${PAGE_PATH}index.html`]) {
        expect(new URL(PUBLIC_KEY_URL, page).href, page).toBe(`${root}${PUBLIC_KEY_PATH}`);
        expect(new URL(UPLOAD_PATH, page).href, page).toBe(`${root}${ENDPOINT_PATH}?action=upload`);
        expect(new URL(RESULTS_PATH, page).href, page).toBe(`${root}${ENDPOINT_PATH}?action=results_get`);
      }
    }
    const contract = fs.readFileSync(path.join(TALIB_DIR, "..", "..", "AQD_ISTIQBAL.md"), "utf8");
    expect(contract.includes(`\`../${ENDPOINT_FILE}?action=<الطلب>\``)).toBe(true);
    expect(contract.includes(`\`${PUBLIC_KEY_URL}\``)).toBe(true);
  });

  it("at the root and in a subfolder: the key is fetched, the results are asked for, and a recording is uploaded", async () => {
    // المجلد الفرعي حقيقي: ما ليس تحته لا يصل إلى الموقع
    expect((await fetch(`${subBase.slice(0, -SUBFOLDER.length)}${PUBLIC_KEY_PATH}`)).status).toBe(404);
    for (const root of [base, subBase]) {
      const at = fromPage(root);
      const sheikhKey = await loadSheikhKey(at, PUBLIC_KEY_URL, fingerprint);
      expect(await loadResults(at, RESULTS_PATH, generateSecret()), root).toBeNull();
      const before = diskFiles().filter((file) => file.endsWith(".srje")).length;
      const info = { surah: 1, fromAyah: 1, toAyah: 1, mimeType: "audio/mp4", recordedAt: "2026-11-25T12:00:00Z", consent: { textVersion: 1, granted: false, minor: false } };
      const locked = await lockRecording(globalThis.crypto.getRandomValues(new Uint8Array(3000)), info, sheikhKey, student, SURAH_LIST);
      expect(await uploadEnvelope(at, UPLOAD_PATH, student, locked), root).toEqual({ ok: true });
      expect(diskFiles().filter((file) => file.endsWith(".srje")), root).toHaveLength(before + 1);
    }
  });
});

describe("the page files", () => {
  const html = fs.readFileSync(path.join(TALIB_DIR, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(TALIB_DIR, "talib.css"), "utf8");
  const glue = fs.readFileSync(ENTRY_FILE, "utf8");
  const logic = fs.readFileSync(path.join(TALIB_DIR, "..", "..", "shared", "safhatTalib.ts"), "utf8");
  const bundle = fs.readFileSync(BUNDLE_FILE, "utf8");

  it("the page is Arabic, right to left, sized for phones, and locked to its own site", () => {
    expect(html.startsWith("<!doctype html>\n")).toBe(true);
    expect(html.includes('<html lang="ar" dir="rtl">')).toBe(true);
    expect(html.includes('<meta name="viewport" content="width=device-width, initial-scale=1">')).toBe(true);
    expect(html.includes('<meta name="referrer" content="no-referrer">')).toBe(true);
    const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
    expect(csp).not.toBeNull();
    const policy = csp![1].split(";").map((part) => part.trim());
    for (const rule of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "connect-src 'self'", "media-src blob:", "base-uri 'none'", "form-action 'none'"]) {
      expect(policy, rule).toContain(rule);
    }
  });

  // الغرض الأول تصحيح التلاوة لا اختبار الحفظ (قرار عمر، 2026-11-18)
  it("the page is named for correcting recitation, and the mushaf button reads «اقرأ على الشيخ»", () => {
    expect(html.match(/<title>([^<]*)<\/title>/)?.[1]).toBe("تصحيح التلاوة");
    expect(html.match(/<h1>([^<]*)<\/h1>/)?.[1]).toBe("تصحيح التلاوة");
    const mushaf = fs.readFileSync(path.join(TALIB_DIR, "..", "..", "client", "public", "mushaf", "index.html"), "utf8");
    expect(mushaf.match(/<button\b[^>]*\bid="tfsRecite"[^>]*>([^<]*)<\/button>/)?.[1]).toBe("اقرأ على الشيخ");
  });

  it("the page loads its own two files only, with no inline script or style", () => {
    expect(Array.from(html.matchAll(/<script\b[^>]*>/g), (m) => m[0])).toEqual(['<script src="talib.js" defer>']);
    expect(Array.from(html.matchAll(/<link\b[^>]*>/g), (m) => m[0])).toEqual(['<link rel="stylesheet" href="talib.css">']);
    expect(html.includes(" style=")).toBe(false);
    expect(html.includes("<style")).toBe(false);
  });

  it("there is no name field and no whole-surah box: the inputs are the save-my-link box, the one ayah number, the consent box, and the owner's two answers", () => {
    const inputs = Array.from(html.matchAll(/<input\b[^>]*>/g), (m) => {
      const tag = m[0];
      return `${tag.match(/type="([^"]+)"/)?.[1]}#${tag.match(/id="([^"]+)"/)?.[1]}`;
    });
    expect(inputs).toEqual(["checkbox#ihfaz", "number#aya", "checkbox#idhn", "radio#baligh", "radio#saghir"]);
    expect(html.match(/checkbox/g)).toHaveLength(2);
    // لا خانة مختارة ابتداءً
    expect(html.includes("checked")).toBe(false);
    expect(html.includes("<textarea")).toBe(false);
    expect(html.includes("<form")).toBe(false);
  });

  // الحفظ برضا مقصود: لا يستجيب للضغط إلا الخانة ونصها، وزر النسيان وحده (عمر، 2026-11-26)
  it("only the save box with its words, and the forget button alone, answer a click", () => {
    expect(html.match(/<label\b[^>]*>/g)?.filter((tag) => tag.includes('id="hifzKhana"'))).toHaveLength(1);
    expect(/<label\b[^>]*>[^]*?id="insa"[^]*?<\/label>/.test(html.match(/<section id="hifz"[^]*?<\/section>/)![0])).toBe(false);
    expect(/(^|\n)section \{[^}]*display: flex;[^}]*flex-direction: column;/.test(css)).toBe(true);
    expect(/(^|\n)#hifzKhana \{\n  align-self: flex-start;\n\}/.test(css)).toBe(true);
  });

  // الرابط الخاص وحده يُحفظ، برضا الطالب، بمفتاح واحد ثابت (قرار عمر، 2026-11-16). ولا تخزين غيره
  it("no address of another site in any page file, and no browser storage but the one key for the saved link", () => {
    for (const [name, text] of Object.entries({ html, css, glue, logic, bundle })) {
      expect(/https?:\/\//.test(text), `${name}: an address`).toBe(false);
      for (const storage of ["sessionStorage", "indexedDB", "caches.", "serviceWorker", "document.cookie", "openDatabase"]) {
        expect(text.includes(storage), `${name}: ${storage}`).toBe(false);
      }
    }
    for (const [name, text] of Object.entries({ html, css, logic })) expect(text.includes("localStorage"), `${name}: localStorage`).toBe(false);
    expect(glue.match(/localStorage/g), "glue: localStorage").toHaveLength(1);
    expect(bundle.match(/localStorage/g), "bundle: localStorage").toHaveLength(1);
    const keyCalls = Array.from(logic.matchAll(/\.(getItem|setItem|removeItem)\(([^,)]*)/g), (m) => m[2]);
    expect(keyCalls.length).toBeGreaterThan(0);
    expect(new Set(keyCalls)).toEqual(new Set(["SAVED_LINK_KEY"]));
    expect(glue.match(/\.(getItem|setItem|removeItem)\(/g)).toBeNull();
    expect(bundle.match(/siraj_talib_rabit/g)).toHaveLength(1);
    expect(css.includes("url(")).toBe(false);
    expect(css.includes("@import")).toBe(false);
  });

  it("the saved bundle is a fresh build", async () => {
    expect(await bundleTalib()).toBe(bundle);
  }, 60_000);

  it("the bundle carries every accepted surah name, and no ayah text", () => {
    expect(surahChoices()).toEqual(SURAH_LIST);
    for (const surah of SURAH_LIST) expect(bundle.includes(surah.name), `name of ${surah.id}`).toBe(true);
    let checked = 0;
    for (const surah of AYAH_TEXTS_SURAHS) {
      for (let i = 0; i < surah.ayahs.length; i++) {
        expect(bundle.includes(surah.ayahs[i]), `surah ${surah.id} ayah ${i + 1}`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
