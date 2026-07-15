import { appendSnapshotLog } from "./logger.js";
import { parseLmstatOutput } from "./lmstatParser.js";
import { runLmstat } from "./lmstatRunner.js";

export class LicenseMonitor {
  /**
   * @param {{
   *   runnerConfig: object,
   *   logDir: string,
   *   featurePattern?: RegExp | null,
   *   pollIntervalMs: number,
   *   includeRaw?: boolean,
   *   runLmstatFn?: typeof runLmstat,
   *   now?: () => string
   * }} options
   */
  constructor(options) {
    this.runnerConfig = options.runnerConfig;
    this.logDir = options.logDir;
    this.featurePattern = options.featurePattern ?? null;
    this.pollIntervalMs = options.pollIntervalMs;
    this.includeRaw = Boolean(options.includeRaw);
    this.snapshotMeta = options.snapshotMeta ?? null;
    this.runLmstatFn = options.runLmstatFn ?? runLmstat;
    this.now = options.now ?? (() => new Date().toISOString());
    this.current = null;
    this.timer = null;
    this.collecting = false;
  }

  async collect() {
    if (this.collecting) {
      return this.current ?? makeErrorSnapshot(this.now(), "Collection is already running.");
    }

    this.collecting = true;
    const capturedAt = this.now();
    try {
      const result = await this.runLmstatFn(this.runnerConfig);
      const parseInput = [result.stdout, result.stderr, result.error].filter(Boolean).join("\n");
      const snapshot = parseLmstatOutput(parseInput, {
        capturedAt,
        featurePattern: this.featurePattern,
      });

      if (!result.ok) {
        snapshot.ok = false;
        snapshot.errors.push(formatRunnerError(result));
      }

      if (this.includeRaw) {
        snapshot.raw = {
          stdout: result.stdout,
          stderr: result.stderr,
        };
      }

      Object.assign(snapshot, this.snapshotMeta);
      await appendSnapshotLog({ logDir: this.logDir, snapshot });
      this.current = snapshot;
      return snapshot;
    } catch (error) {
      const snapshot = makeErrorSnapshot(capturedAt, error?.message ?? String(error));
      Object.assign(snapshot, this.snapshotMeta);
      await appendSnapshotLog({ logDir: this.logDir, snapshot });
      this.current = snapshot;
      return snapshot;
    } finally {
      this.collecting = false;
    }
  }

  start() {
    if (this.timer) {
      return;
    }

    void this.collect();
    this.timer = setInterval(() => {
      void this.collect();
    }, this.pollIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (!this.timer) {
      return;
    }
    clearInterval(this.timer);
    this.timer = null;
  }

  isRunning() {
    return Boolean(this.timer);
  }
}

function formatRunnerError(result) {
  const command = [result.file, ...(result.args ?? [])].filter(Boolean).join(" ");
  const details = result.stderr || result.error || `exit code ${result.exitCode}`;
  return command ? `lmstat command failed (${command}): ${details}` : `lmstat command failed: ${details}`;
}

function makeErrorSnapshot(capturedAt, message) {
  return {
    ok: false,
    capturedAt,
    totals: { featureCount: 0, issued: 0, inUse: 0 },
    features: [],
    errors: [message],
  };
}
