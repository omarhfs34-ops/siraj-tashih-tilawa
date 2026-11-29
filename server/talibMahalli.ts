// خادم التجربة المحلية لصفحة الطالب (المرحلة 4): الصفحة والمفتاح العام والمستقبِل التجريبي على عنوان واحد،
// كما ستكون على الاستضافة، فلا رؤوس CORS. يستمع على 127.0.0.1 وحده. لا يستورده خادم الأداة ولا يدخل في بنائه.
// لا يغيّر عقد الاستقبال: طلبات /istiqbal.php تُسلَّم إلى المستقبِل التجريبي كما هي.
// التشغيل اليدوي بيد الشيخ، بعد بناء الصفحة بـscripts/binaTalib.ts:
//   npx tsx server/talibMahalli.ts
// والمنفذ بـSIRAJ_TALIB_PORT. ولا يُشغَّل مع server/istiqbalTajribi.ts معًا: المنفذ الافتراضي واحد.

import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { ENDPOINT_PATH } from "../shared/istiqbalConst";
import { PUBLIC_KEY_PATH } from "../shared/safhatTalib";
import { pathExists, privatePaths, RefusedError, REPO_ROOT, runScript } from "./hifzKhass";
import { createReceiver, listenLocal, LISTEN_HOST, portFromEnv, receiverOptionsFromPrivateFiles } from "./istiqbalTajribi";

export const PAGE_PATH = "/talib/";
export const TALIB_DIR = path.join(REPO_ROOT, "istidafa", "talib");

type Served = { file: string; type: string };

// المسارات المسموحة وحدها، حرفًا بحرف
export function servedFiles(talibDir: string, publicKeyFile: string): Record<string, Served> {
  const html = { file: path.join(talibDir, "index.html"), type: "text/html; charset=utf-8" };
  return {
    [PAGE_PATH]: html,
    [`${PAGE_PATH}index.html`]: html,
    [`${PAGE_PATH}talib.js`]: { file: path.join(talibDir, "talib.js"), type: "text/javascript; charset=utf-8" },
    [`${PAGE_PATH}talib.css`]: { file: path.join(talibDir, "talib.css"), type: "text/css; charset=utf-8" },
    [PUBLIC_KEY_PATH]: { file: publicKeyFile, type: "text/plain; charset=us-ascii" },
  };
}

// المصحف بجوار صفحة الطالب، كما سيكونان على الاستضافة، فيُجرَّب زرّا «اقرأ على الشيخ» بعنوانهما النسبي
export const MUSHAF_PATH = "/mushaf/";
export const MUSHAF_DIR = path.join(REPO_ROOT, "client", "public", "mushaf");
const MUSHAF_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2",
};

// ملفات المصحف تُعدّ عند التشغيل وتُقدَّم بأسمائها حرفًا بحرف. لا روابط رمزية، ولا أنواع غير هذه
export function mushafFiles(mushafDir: string): Record<string, Served> {
  const files: Record<string, Served> = {};
  const walk = (dir: string, prefix: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, `${prefix}${entry.name}/`);
      } else if (entry.isFile()) {
        const type = MUSHAF_TYPES[path.extname(entry.name)];
        if (type) files[`${prefix}${entry.name}`] = { file: full, type };
      }
    }
  };
  walk(mushafDir, MUSHAF_PATH);
  const index = files[`${MUSHAF_PATH}index.html`];
  if (index) files[MUSHAF_PATH] = index;
  return files;
}

function commonHeaders(): Record<string, string> {
  return { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
}

function notFound(res: http.ServerResponse): void {
  const text = "not found\n";
  res.writeHead(404, { ...commonHeaders(), "Content-Type": "text/plain; charset=utf-8", "Content-Length": String(Buffer.byteLength(text)) });
  res.end(text);
}

export function createLocalSite(options: { receiver: http.Server; talibDir: string; publicKeyFile: string; mushafDir: string }): http.Server {
  const files = { ...mushafFiles(options.mushafDir), ...servedFiles(options.talibDir, options.publicKeyFile) };
  return http.createServer((req, res) => {
    const rawUrl = req.url ?? "";
    const queryAt = rawUrl.indexOf("?");
    const rawPath = queryAt === -1 ? rawUrl : rawUrl.slice(0, queryAt);

    // ملف الاستقبال: إلى المستقبِل التجريبي كما هو
    if (rawPath === ENDPOINT_PATH) {
      options.receiver.emit("request", req, res);
      return;
    }

    if (req.method !== "GET" || !Object.prototype.hasOwnProperty.call(files, rawPath)) {
      notFound(res);
      return;
    }
    const served = files[rawPath];
    let bytes: Buffer;
    try {
      if (!fs.lstatSync(served.file).isFile()) throw new Error("not a plain file");
      bytes = fs.readFileSync(served.file);
    } catch {
      notFound(res);
      return;
    }
    res.writeHead(200, { ...commonHeaders(), "Content-Type": served.type, "Content-Length": String(bytes.length) });
    res.end(bytes);
  });
}

async function main(): Promise<void> {
  const port = portFromEnv("SIRAJ_TALIB_PORT", 3900);
  const paths = privatePaths();
  if (!pathExists(paths.publicKeyFile)) {
    throw new RefusedError(`${paths.publicKeyFile} does not exist; generate the sheikh key first`);
  }
  if (!pathExists(path.join(TALIB_DIR, "talib.js"))) {
    throw new RefusedError("istidafa/talib/talib.js does not exist; build it first with scripts/binaTalib.ts");
  }
  const options = receiverOptionsFromPrivateFiles();
  const receiver = createReceiver(options);
  const site = createLocalSite({ receiver, talibDir: TALIB_DIR, publicKeyFile: paths.publicKeyFile, mushafDir: MUSHAF_DIR });
  const actualPort = await listenLocal(site, port);
  console.log(`PAGE: http://${LISTEN_HOST}:${actualPort}${PAGE_PATH}  (open the student's private link, not this address)`);
  console.log(`MUSHAF: http://${LISTEN_HOST}:${actualPort}${MUSHAF_PATH}index.html`);
  console.log(`RECEIVER: http://${LISTEN_HOST}:${actualPort}${ENDPOINT_PATH}`);
  console.log(`DATA DIR: ${options.dataDir}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runScript(main, ["RosterError"]);
}
