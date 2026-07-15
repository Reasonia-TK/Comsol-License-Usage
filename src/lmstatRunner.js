import { execFile } from "node:child_process";

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 */
export function normalizeRunnerConfig(env = process.env) {
  return {
    lmutilPath: stringOrDefault(env.LMUTIL_PATH, "lmutil"),
    license: stringOrDefault(env.COMSOL_LICENSE, stringOrDefault(env.LM_LICENSE_FILE, "")),
    timeoutMs: positiveIntegerOrDefault(env.LMSTAT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
  };
}

/**
 * @param {{ lmutilPath: string, license?: string }} config
 */
export function buildLmstatInvocation(config) {
  const args = isDirectLmstatExecutable(config.lmutilPath) ? ["-a"] : ["lmstat", "-a"];
  if (config.license?.trim()) {
    args.push("-c", config.license.trim());
  }

  return {
    file: config.lmutilPath || "lmutil",
    args,
  };
}

/**
 * Execute lmutil without a shell so license/server strings are not re-parsed.
 *
 * @param {{ lmutilPath: string, license?: string, timeoutMs?: number }} config
 */
export function runLmstat(config) {
  const invocation = buildLmstatInvocation(config);
  const timeout = positiveIntegerOrDefault(config.timeoutMs, DEFAULT_TIMEOUT_MS);

  return new Promise((resolve) => {
    execFile(
      invocation.file,
      invocation.args,
      {
        timeout,
        windowsHide: true,
        maxBuffer: 16 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          file: invocation.file,
          args: invocation.args,
          stdout: stdout ?? "",
          stderr: stderr ?? "",
          exitCode: typeof error?.code === "number" ? error.code : error ? 1 : 0,
          signal: error?.signal ?? null,
          error: error?.message ?? "",
        });
      },
    );
  });
}

function stringOrDefault(value, fallback) {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized || fallback;
}

function isDirectLmstatExecutable(filePath) {
  const fileName = String(filePath ?? "")
    .split(/[\\/]/)
    .pop()
    ?.toLowerCase()
    .replace(/\.exe$/, "");
  return fileName === "lmstat";
}

function positiveIntegerOrDefault(value, fallback) {
  const number = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}
