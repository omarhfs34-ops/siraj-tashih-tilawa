// يولّد زوج مفتاح الشيخ مرة واحدة، ولا يكتب فوق مفتاح موجود أبدًا.
// لا يستورده الخادم ولا يدخل في بنائه. يُشغَّل بيد الشيخ:
//   npx tsx server/sheikhKeygen.ts
// المكان الافتراضي خارج المستودع، ويُغيَّر بـSIRAJ_SHEIKH_KEY_DIR (ويُرفض إن كان داخل المستودع).

import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { exportPrivateKeyPem, exportPublicKeyPem, generateSheikhKeyPair, publicKeyFingerprint } from "../shared/tashfir";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEY_ROOT = path.resolve(process.env.SIRAJ_SHEIKH_KEY_DIR || path.join(os.homedir(), "siraj_sheikh_keys"));
const PRIVATE_DIR = path.join(KEY_ROOT, "private");
const PUBLIC_DIR = path.join(KEY_ROOT, "public");
const PRIVATE_FILE = path.join(PRIVATE_DIR, "sheikh_private.pkcs8.pem");
const PUBLIC_FILE = path.join(PUBLIC_DIR, "sheikh_public.spki.pem");
const FINGERPRINT_FILE = path.join(PUBLIC_DIR, "sheikh_public.sha256.txt");
const OWNER_ONLY_DIR = 0o700;
const OWNER_ONLY_FILE = 0o600;

function refuse(message: string): never {
  console.error(`REFUSED: ${message}`);
  process.exit(1);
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

function ensureOwnerOnlyDir(dir: string): void {
  if (fs.existsSync(dir)) {
    const stat = fs.lstatSync(dir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) refuse(`${dir} exists and is not a plain directory`);
    if ((stat.mode & 0o077) !== 0) refuse(`${dir} is readable by others (mode ${(stat.mode & 0o777).toString(8)}); expected ${OWNER_ONLY_DIR.toString(8)}`);
    return;
  }
  fs.mkdirSync(dir, { mode: OWNER_ONLY_DIR });
  fs.chmodSync(dir, OWNER_ONLY_DIR);
}

function writeOnce(file: string, content: string): void {
  // wx: يفشل إن وُجد الملف، فلا كتابة فوق مفتاح أبدًا
  fs.writeFileSync(file, content, { flag: "wx", mode: OWNER_ONLY_FILE });
  const mode = fs.statSync(file).mode & 0o777;
  if (mode !== OWNER_ONLY_FILE) refuse(`${file} was written with mode ${mode.toString(8)}; expected ${OWNER_ONLY_FILE.toString(8)}`);
}

async function main(): Promise<void> {
  const realRepo = fs.realpathSync(REPO_ROOT);
  if (isInside(REPO_ROOT, KEY_ROOT) || isInside(realRepo, realExistingAncestor(KEY_ROOT))) {
    refuse(`key folder ${KEY_ROOT} is inside the repository ${REPO_ROOT}`);
  }
  for (const file of [PRIVATE_FILE, PUBLIC_FILE, FINGERPRINT_FILE]) {
    if (fs.existsSync(file)) refuse(`${file} already exists; nothing was written`);
  }

  const pair = await generateSheikhKeyPair();
  const privatePem = await exportPrivateKeyPem(pair.privateKey);
  const publicPem = await exportPublicKeyPem(pair.publicKey);
  const fingerprint = await publicKeyFingerprint(pair.publicKey);

  ensureOwnerOnlyDir(KEY_ROOT);
  ensureOwnerOnlyDir(PRIVATE_DIR);
  ensureOwnerOnlyDir(PUBLIC_DIR);
  writeOnce(PRIVATE_FILE, privatePem);
  writeOnce(PUBLIC_FILE, publicPem);
  writeOnce(FINGERPRINT_FILE, `${fingerprint}\n`);

  console.log(`PRIVATE KEY (copy this file by hand to the approved USB): ${PRIVATE_FILE}`);
  console.log(`PUBLIC KEY (to be uploaded to the site later): ${PUBLIC_FILE}`);
  console.log(`FINGERPRINT FILE: ${FINGERPRINT_FILE}`);
  console.log(`FINGERPRINT SHA-256: ${fingerprint}`);
}

main().catch((error) => {
  console.error("FAILED:", error instanceof Error ? error.message : error);
  process.exit(1);
});
