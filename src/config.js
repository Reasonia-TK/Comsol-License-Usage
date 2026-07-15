import { readFileSync } from "node:fs";
import path from "node:path";

import { normalizeRunnerConfig } from "./lmstatRunner.js";
import { defaultSettingsPath, loadSettings, resolveServers, settingsToEnvOverrides } from "./settingsStore.js";

const DEFAULT_PORT = 3100;
const DEFAULT_POLL_INTERVAL_SECONDS = 60;

/**
 * 優先順位: 設定ファイル(config.json) > 環境変数 > .env > デフォルト
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @param {string} cwd
 * @param {{ settingsPath?: string }} [options]
 */
export function normalizeAppConfig(env = process.env, cwd = process.cwd(), options = {}) {
  const settingsPath = options.settingsPath ?? defaultSettingsPath(env, cwd);
  const settings = loadSettings(settingsPath);
  const resolvedEnv = { ...loadDotEnvDefaults(env, cwd), ...settingsToEnvOverrides(settings) };
  const baseRunner = normalizeRunnerConfig(resolvedEnv);

  const servers = resolveServers(settings, resolvedEnv).map((server) => ({
    id: server.id,
    name: server.name,
    license: server.license,
    featurePatternText: server.featureFilter,
    featurePattern: server.featureFilter ? new RegExp(server.featureFilter) : null,
    runner: { ...baseRunner, license: server.license },
  }));

  // 旧 API 互換のため先頭サーバーの値をトップレベルにも残す
  const first = servers[0] ?? { featurePatternText: "", featurePattern: null, runner: baseRunner };

  return {
    settingsPath,
    host: stringOrDefault(resolvedEnv.HOST, "127.0.0.1"),
    port: positiveIntegerOrDefault(resolvedEnv.PORT, DEFAULT_PORT),
    logDir: path.resolve(cwd, stringOrDefault(resolvedEnv.LOG_DIR, "data/logs")),
    pollIntervalMs: positiveIntegerOrDefault(resolvedEnv.POLL_INTERVAL_SECONDS, DEFAULT_POLL_INTERVAL_SECONDS) * 1000,
    servers,
    featurePatternText: first.featurePatternText,
    featurePattern: first.featurePattern,
    includeRaw: resolvedEnv.LOG_RAW === "1" || /^true$/i.test(resolvedEnv.LOG_RAW ?? ""),
    runner: first.runner,
  };
}

function loadDotEnvDefaults(env, cwd) {
  const envPath = path.resolve(cwd, ".env");

  try {
    const text = readFileSync(envPath, "utf8");
    return { ...parseDotEnv(text), ...env };
  } catch (error) {
    if (error?.code === "ENOENT") {
      return env;
    }
    throw error;
  }
}

function parseDotEnv(text) {
  const parsed = {};

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    const rawValue = line.slice(separatorIndex + 1).trim();
    if (!key) {
      continue;
    }

    parsed[key] = unquoteEnvValue(rawValue);
  }

  return parsed;
}

function unquoteEnvValue(value) {
  if (value.length >= 2) {
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.at(-1) === quote) {
      return value.slice(1, -1);
    }
  }

  return value;
}

export function publicConfig(config) {
  return {
    host: config.host,
    port: config.port,
    logDir: config.logDir,
    pollIntervalSeconds: Math.round(config.pollIntervalMs / 1000),
    featureFilter: config.featurePatternText || "",
    lmutilPath: config.runner.lmutilPath,
    license: config.runner.license || "(LM_LICENSE_FILE or lmutil default)",
    includeRaw: config.includeRaw,
    servers: (config.servers ?? []).map((server) => ({
      id: server.id,
      name: server.name,
      license: server.license,
      featureFilter: server.featurePatternText,
    })),
  };
}

function stringOrDefault(value, fallback) {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized || fallback;
}

function positiveIntegerOrDefault(value, fallback) {
  const number = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}
