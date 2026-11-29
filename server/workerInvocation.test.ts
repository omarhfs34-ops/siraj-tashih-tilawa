import { describe, it, expect } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  buildWorkerInvocation,
  runWorker,
  DEFAULT_WORKER_PYTHON,
  DEFAULT_WORKER_PATH,
} from "./workerInvocation";

const HOSTILE_AUDIO = '/tmp/a"b$HOME`id`.m4a';

const base = { audio: HOSTILE_AUDIO, surah: 1, ayah: 5, outFile: "/tmp/o.json", tempDir: "/tmp/w" };

describe("buildWorkerInvocation", () => {
  it("returns an argument list, not a command string", () => {
    const inv = buildWorkerInvocation(base, {});
    expect(inv.file).toBe(DEFAULT_WORKER_PYTHON);
    expect(Array.isArray(inv.args)).toBe(true);
    expect(inv.args).toEqual([
      DEFAULT_WORKER_PATH,
      "--audio", HOSTILE_AUDIO,
      "--surah", "1",
      "--ayah", "5",
      "--out", "/tmp/o.json",
      "--temp-dir", "/tmp/w",
    ]);
  });

  it("reads interpreter and worker path from env", () => {
    const inv = buildWorkerInvocation(base, {
      SIRAJ_WORKER_PYTHON: "/opt/py/bin/python",
      SIRAJ_WORKER_PATH: "/opt/w.py",
    });
    expect(inv.file).toBe("/opt/py/bin/python");
    expect(inv.args[0]).toBe("/opt/w.py");
  });
});

describe("runWorker", () => {
  it("passes a path containing \" and $ to the worker literally, as one argument", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "siraj-worker-test-"));
    try {
      const hostileAudio = `${dir}/a"b$HOME$(touch ${dir}/pwned)\`id\`.m4a`;
      const fakeWorker = path.join(dir, "fake_worker.js");
      fs.writeFileSync(
        fakeWorker,
        "process.stdout.write(JSON.stringify(process.argv.slice(2)));",
      );
      const { stdout } = await runWorker({ ...base, audio: hostileAudio }, {
        ...process.env,
        SIRAJ_WORKER_PYTHON: process.execPath,
        SIRAJ_WORKER_PATH: fakeWorker,
      });
      const argv: string[] = JSON.parse(stdout);
      const i = argv.indexOf("--audio");
      expect(argv[i + 1]).toBe(hostileAudio);
      expect(argv).toHaveLength(10);
      expect(fs.existsSync(path.join(dir, "pwned"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
