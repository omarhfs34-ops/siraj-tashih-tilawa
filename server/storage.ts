// Storage is local only: files are stored in the folder named by SIRAJ_LOCAL_STORAGE_DIR
// and served from /local-storage/{key}. Without it, storagePut and storageGetSignedUrl throw.
// The Manus (Forge/S3) upload and download code below is left over from the template
// and is never reached.

import fs from "fs";
import path from "path";
import { ENV } from "./_core/env";

const LOCAL_URL_PREFIX = "/local-storage/";

function getLocalStorageDir(): string | null {
  const dir = process.env.SIRAJ_LOCAL_STORAGE_DIR;
  return dir ? path.resolve(dir) : null;
}

function assertSafeLocalKey(relKey: string): void {
  if (relKey.includes("..") || relKey.startsWith("/")) {
    throw new Error(`Invalid storage key: ${relKey}`);
  }
}

export function resolveLocalStoragePath(baseDir: string, relKey: string): string {
  assertSafeLocalKey(relKey);
  const resolved = path.resolve(baseDir, relKey);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error(`Storage key escapes storage dir: ${relKey}`);
  }
  return resolved;
}

function getForgeConfig() {
  const forgeUrl = ENV.forgeApiUrl;
  const forgeKey = ENV.forgeApiKey;

  if (!forgeUrl || !forgeKey) {
    throw new Error(
      "Storage config missing: set BUILT_IN_FORGE_API_URL and BUILT_IN_FORGE_API_KEY",
    );
  }

  return { forgeUrl: forgeUrl.replace(/\/+$/, ""), forgeKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  const localDir = getLocalStorageDir();
  if (!localDir) {
    throw new Error(
      "SIRAJ_LOCAL_STORAGE_DIR is not set: student audio is stored on local disk only and is never uploaded",
    );
  }
  if (localDir) {
    // Validate before the hash suffix, which could otherwise rewrite a ".." segment
    assertSafeLocalKey(relKey);
    const key = appendHashSuffix(relKey);
    const filePath = resolveLocalStoragePath(localDir, key);
    await fs.promises.mkdir(path.dirname(filePath), { recursive: true });
    await fs.promises.writeFile(filePath, data);
    return { key, url: `${LOCAL_URL_PREFIX}${key}` };
  }

  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = appendHashSuffix(normalizeKey(relKey));

  // 1. Get presigned PUT URL from Forge
  const presignUrl = new URL("v1/storage/presign/put", forgeUrl + "/");
  presignUrl.searchParams.set("path", key);

  const presignResp = await fetch(presignUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }

  const { url: s3Url } = (await presignResp.json()) as { url: string };
  if (!s3Url) throw new Error("Forge returned empty presign URL");

  // 2. PUT file directly to S3
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });

  const uploadResp = await fetch(s3Url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: blob,
  });

  if (!uploadResp.ok) {
    throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  }

  return { key, url: `/manus-storage/${key}` };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const localDir = getLocalStorageDir();
  if (localDir) {
    resolveLocalStoragePath(localDir, relKey);
    return { key: relKey, url: `${LOCAL_URL_PREFIX}${relKey}` };
  }

  const key = normalizeKey(relKey);
  return { key, url: `/manus-storage/${key}` };
}

// Local mode returns an absolute disk path: the worker accepts a path as --audio
export async function storageGetSignedUrl(relKey: string): Promise<string> {
  const localDir = getLocalStorageDir();
  if (!localDir) {
    throw new Error(
      "SIRAJ_LOCAL_STORAGE_DIR is not set: student audio is read from local disk only and is never fetched from an external server",
    );
  }
  if (localDir) return resolveLocalStoragePath(localDir, relKey);

  const { forgeUrl, forgeKey } = getForgeConfig();
  const key = normalizeKey(relKey);

  const getUrl = new URL("v1/storage/presign/get", forgeUrl + "/");
  getUrl.searchParams.set("path", key);

  const resp = await fetch(getUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!resp.ok) {
    const msg = await resp.text().catch(() => resp.statusText);
    throw new Error(`Storage signed URL failed (${resp.status}): ${msg}`);
  }

  const { url } = (await resp.json()) as { url: string };
  return url;
}
