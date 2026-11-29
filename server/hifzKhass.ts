// مساعد الملفات الخاصة لسكربتات الشيخ: الأسرار وقائمة الطلاب.
// كل شيء خارج المستودع، بجوار مفتاح الشيخ، وبصلاحيات صاحبه وحده.
// استيراد هذا الملف لا يقرأ ولا يكتب شيئًا. ولا يستورده الخادم ولا يدخل في بنائه.
// المكان الافتراضي يُغيَّر بـSIRAJ_SHEIKH_KEY_DIR كما في server/sheikhKeygen.ts (ويُرفض إن كان داخل المستودع).

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const OWNER_ONLY_DIR = 0o700;
export const OWNER_ONLY_FILE = 0o600;

// رفض مقصود: لم يُكتب شيء، والسبب في الرسالة
export class RefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefusedError";
  }
}

export type PrivatePaths = {
  root: string;
  privateDir: string;
  publicDir: string;
  sealSecretFile: string;
  sheikhSecretFile: string;
  rosterFile: string;
  fingerprintFile: string;
  // المفتاح العام، كما يكتبه server/sheikhKeygen.ts. علنيّ، ويُقدَّم للصفحة
  publicKeyFile: string;
};

export function privatePaths(root?: string): PrivatePaths {
  const keyRoot = path.resolve(root ?? (process.env.SIRAJ_SHEIKH_KEY_DIR || path.join(os.homedir(), "siraj_sheikh_keys")));
  const privateDir = path.join(keyRoot, "private");
  const publicDir = path.join(keyRoot, "public");
  return {
    root: keyRoot,
    privateDir,
    publicDir,
    sealSecretFile: path.join(privateDir, "khatm_secret.txt"),
    sheikhSecretFile: path.join(privateDir, "sheikh_secret.txt"),
    rosterFile: path.join(privateDir, "talaba.json"),
    fingerprintFile: path.join(publicDir, "sheikh_public.sha256.txt"),
    publicKeyFile: path.join(publicDir, "sheikh_public.spki.pem"),
  };
}

function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

// أقرب أصل موجود للمسار، بعد فك الروابط الرمزية
function realExistingAncestor(p: string): string {
  let current = p;
  while (!fs.existsSync(current)) current = path.dirname(current);
  return fs.realpathSync(current);
}

export function assertOutsideRepo(dir: string, repoRoot: string = REPO_ROOT): void {
  const resolved = path.resolve(dir);
  const realRepo = fs.realpathSync(repoRoot);
  if (isInside(repoRoot, resolved) || isInside(realRepo, realExistingAncestor(resolved))) {
    throw new RefusedError(`${resolved} is inside the repository ${repoRoot}`);
  }
}

// هل في هذا المسار شيء، ولو رابطًا رمزيًّا مقطوعًا
export function pathExists(p: string): boolean {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

export function ensureOwnerOnlyDir(dir: string): void {
  if (pathExists(dir)) {
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new RefusedError(`${dir} exists and is not a plain directory`);
    }
    if ((stat.mode & 0o077) !== 0) {
      throw new RefusedError(`${dir} is open to others (mode ${(stat.mode & 0o777).toString(8)}); expected ${OWNER_ONLY_DIR.toString(8)}`);
    }
    return;
  }
  fs.mkdirSync(dir, { mode: OWNER_ONLY_DIR });
  fs.chmodSync(dir, OWNER_ONLY_DIR);
}

// يكتب ملفًّا جديدًا لصاحبه وحده. wx: يفشل إن وُجد الملف، فلا كتابة فوق موجود أبدًا
export function writeOnce(file: string, content: string): void {
  if (pathExists(file)) throw new RefusedError(`${file} already exists; nothing was written`);
  fs.writeFileSync(file, content, { flag: "wx", mode: OWNER_ONLY_FILE });
  const mode = fs.statSync(file).mode & 0o777;
  if (mode !== OWNER_ONLY_FILE) {
    throw new RefusedError(`${file} was written with mode ${mode.toString(8)}; expected ${OWNER_ONLY_FILE.toString(8)}`);
  }
}

// يقرأ ملفًّا خاصًّا، ويرفض إن لم يكن ملفًّا عاديًّا لصاحبه وحده
export function readOwnerOnly(file: string): string {
  if (!pathExists(file)) throw new RefusedError(`${file} does not exist`);
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new RefusedError(`${file} is not a plain file`);
  if ((stat.mode & 0o077) !== 0) {
    throw new RefusedError(`${file} is open to others (mode ${(stat.mode & 0o777).toString(8)}); expected ${OWNER_ONLY_FILE.toString(8)}`);
  }
  return fs.readFileSync(file, "utf8");
}

// يستبدل محتوى ملف خاص دفعة واحدة: يكتب نسخة جديدة بجواره ثم يضعها مكانه،
// فلا يبقى الملف نصف مكتوب إن انقطع العمل. ويرفض إن وُجدت نسخة مؤقتة من محاولة سابقة
export function replaceOwnerOnly(file: string, content: string): void {
  const temporary = `${file}.tmp`;
  writeOnce(temporary, content);
  fs.renameSync(temporary, file);
  const mode = fs.statSync(file).mode & 0o777;
  if (mode !== OWNER_ONLY_FILE) {
    throw new RefusedError(`${file} has mode ${mode.toString(8)}; expected ${OWNER_ONLY_FILE.toString(8)}`);
  }
}

// يشغّل سكربتًا: الرفض المقصود يُطبع بـREFUSED، وغيره بـFAILED، والخروج برمز 1 فيهما
export function runScript(main: () => Promise<void>, refusalNames: readonly string[] = []): void {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    const refused = error instanceof Error && (error instanceof RefusedError || refusalNames.includes(error.name));
    console.error(`${refused ? "REFUSED" : "FAILED"}: ${message}`);
    process.exit(1);
  });
}
