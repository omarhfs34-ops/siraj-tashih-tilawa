import { execFile } from "child_process";
import os from "os";
import path from "path";
import util from "util";

const execFileAsync = util.promisify(execFile);

export const DEFAULT_WORKER_PYTHON = "python3";
export const DEFAULT_WORKER_PATH = path.resolve(process.cwd(), "server", "muaalem_worker.py");
export const WORKER_TIMEOUT_MS = 600_000;
// ملفات كل تشغيل للعامل: مجلده المؤقت وملف ناتجه (server/db.ts). يمسحها التشغيل نفسه، والحذف بعد ثلاثين يومًا لما بقي
export const AI_RUNS_DIR = path.join(os.tmpdir(), "siraj_ai_runs");

export type WorkerParams = {
  audio: string;
  surah: number;
  ayah: number;
  outFile: string;
  tempDir: string;
};

export type WorkerInvocation = { file: string; args: string[] };

export function buildWorkerInvocation(
  params: WorkerParams,
  env: NodeJS.ProcessEnv = process.env,
): WorkerInvocation {
  const file = env.SIRAJ_WORKER_PYTHON || DEFAULT_WORKER_PYTHON;
  const workerPath = env.SIRAJ_WORKER_PATH || DEFAULT_WORKER_PATH;
  return {
    file,
    args: [
      workerPath,
      "--audio", params.audio,
      "--surah", String(params.surah),
      "--ayah", String(params.ayah),
      "--out", params.outFile,
      "--temp-dir", params.tempDir,
    ],
  };
}

// No shell: arguments reach the worker verbatim. The worker inherits env (incl. SIRAJ_REPRO_ROOT).
export async function runWorker(params: WorkerParams, env: NodeJS.ProcessEnv = process.env) {
  const { file, args } = buildWorkerInvocation(params, env);
  return execFileAsync(file, args, { timeout: WORKER_TIMEOUT_MS, env });
}
