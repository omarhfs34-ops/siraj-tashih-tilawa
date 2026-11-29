import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { storageGetSignedUrl, storagePut } from "./storage";

const ENV_NAME = "SIRAJ_LOCAL_STORAGE_DIR";

describe("local storage (SIRAJ_LOCAL_STORAGE_DIR)", () => {
  let tmpDir: string;
  let savedEnv: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-storage-"));
    savedEnv = process.env[ENV_NAME];
  });

  afterEach(() => {
    if (savedEnv === undefined) delete process.env[ENV_NAME];
    else process.env[ENV_NAME] = savedEnv;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns the same bytes after put then read", async () => {
    process.env[ENV_NAME] = tmpDir;
    const bytes = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0xff]);

    const { key, url } = await storagePut("recitations/sub_test.webm", bytes, "audio/webm");
    expect(url).toBe(`/local-storage/${key}`);

    const filePath = await storageGetSignedUrl(key);
    expect(filePath.startsWith(path.resolve(tmpDir) + path.sep)).toBe(true);
    expect(fs.readFileSync(filePath).equals(bytes)).toBe(true);
  });

  it("rejects keys containing ..", async () => {
    process.env[ENV_NAME] = tmpDir;

    await expect(storagePut("../escape.webm", Buffer.from("x"))).rejects.toThrow(/Invalid storage key/);
    await expect(storageGetSignedUrl("recitations/../../etc/passwd")).rejects.toThrow(/Invalid storage key/);
    expect(fs.readdirSync(tmpDir)).toHaveLength(0);
  });

  it("does not touch the disk when the variable is unset", async () => {
    delete process.env[ENV_NAME];
    const mkdirSpy = vi.spyOn(fs.promises, "mkdir");
    const writeSpy = vi.spyOn(fs.promises, "writeFile");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network disabled in test")));

    // Saving is refused when SIRAJ_LOCAL_STORAGE_DIR is unset; no external path is reached
    await expect(storagePut("recitations/sub_test.webm", Buffer.from("x"))).rejects.toThrow();
    expect(mkdirSpy).not.toHaveBeenCalled();
    expect(writeSpy).not.toHaveBeenCalled();
  });
});
