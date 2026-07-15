import { LicenseMonitor } from "./monitor.js";

/**
 * 複数ライセンスサーバーを監視する。サーバーごとに LicenseMonitor を1つ持ち、
 * スナップショットには serverId / serverName を付与して共有ログに追記する。
 */
export class MonitorPool {
  /**
   * @param {{
   *   servers: Array<{ id: string, name: string, license: string, featurePattern?: RegExp | null, runner: object }>,
   *   logDir: string,
   *   pollIntervalMs: number,
   *   includeRaw?: boolean,
   *   runLmstatFn?: Function,
   *   now?: () => string
   * }} options
   */
  constructor(options) {
    this.runLmstatFn = options.runLmstatFn;
    this.now = options.now;
    this.entries = [];
    this.reconfigure(options);
  }

  /**
   * サーバー構成や共通設定を差し替える。同じ id のサーバーは直近の
   * スナップショット(current)を引き継ぐ。稼働中なら再開する。
   *
   * @param {{ servers?: object[], logDir?: string, pollIntervalMs?: number, includeRaw?: boolean }} options
   */
  reconfigure(options) {
    const wasRunning = this.isRunning();
    const previous = new Map(this.entries.map((entry) => [entry.server.id, entry.monitor]));
    this.stop();

    this.logDir = options.logDir ?? this.logDir;
    this.pollIntervalMs = options.pollIntervalMs ?? this.pollIntervalMs;
    this.includeRaw = options.includeRaw !== undefined ? Boolean(options.includeRaw) : this.includeRaw;

    this.entries = (options.servers ?? this.servers).map((server) => {
      const monitor = new LicenseMonitor({
        runnerConfig: server.runner,
        logDir: this.logDir,
        featurePattern: server.featurePattern ?? null,
        pollIntervalMs: this.pollIntervalMs,
        includeRaw: this.includeRaw,
        runLmstatFn: this.runLmstatFn,
        now: this.now,
        snapshotMeta: { serverId: server.id, serverName: server.name },
      });
      monitor.current = previous.get(server.id)?.current ?? null;
      return { server, monitor };
    });

    if (wasRunning) {
      this.start();
    }
  }

  get servers() {
    return this.entries.map((entry) => entry.server);
  }

  get defaultServerId() {
    return this.entries[0]?.server.id ?? null;
  }

  start() {
    for (const entry of this.entries) {
      entry.monitor.start();
    }
  }

  stop() {
    for (const entry of this.entries) {
      entry.monitor.stop();
    }
  }

  isRunning() {
    return this.entries.some((entry) => entry.monitor.isRunning());
  }

  /**
   * @param {string} [serverId] 省略時は全サーバーを取得
   * @returns {Promise<object[]>} 取得したスナップショット(サーバー登録順)
   */
  async collect(serverId) {
    const targets = serverId ? this.entries.filter((entry) => entry.server.id === serverId) : this.entries;
    if (serverId && targets.length === 0) {
      throw new RangeError(`server "${serverId}" は登録されていません`);
    }
    return Promise.all(targets.map((entry) => entry.monitor.collect()));
  }

  /**
   * @returns {Array<{ server: { id: string, name: string, license: string }, snapshot: object | null }>}
   */
  currents() {
    return this.entries.map((entry) => ({
      server: {
        id: entry.server.id,
        name: entry.server.name,
        license: entry.server.license,
      },
      snapshot: entry.monitor.current,
    }));
  }
}
