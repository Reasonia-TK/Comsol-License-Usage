import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SETTINGS_KEYS = [
  "servers",
  "lmutilPath",
  "pollIntervalSeconds",
  "logDir",
  "includeRaw",
  "port",
  "host",
];

export const DEFAULT_SERVER_ID = "default";

const MAX_PORT = 65535;

/**
 * 設定ファイルの既定パス。Electron からは userData を、CLI からは
 * SETTINGS_PATH または cwd の data/config.json を使う。
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 * @param {string} cwd
 */
export function defaultSettingsPath(env = process.env, cwd = process.cwd()) {
  const fromEnv = typeof env.SETTINGS_PATH === "string" ? env.SETTINGS_PATH.trim() : "";
  return path.resolve(cwd, fromEnv || path.join("data", "config.json"));
}

/**
 * @param {string} settingsPath
 * @returns {Record<string, unknown>} 保存済み設定(存在しなければ空オブジェクト)
 */
export function loadSettings(settingsPath) {
  let text;
  try {
    text = readFileSync(settingsPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      return {};
    }
    throw new Error(`設定ファイルを読み込めません (${settingsPath}): ${error?.message ?? error}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`設定ファイルが不正な JSON です (${settingsPath}): ${error?.message ?? error}`);
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`設定ファイルはオブジェクトである必要があります (${settingsPath})`);
  }

  return migrateSettings(parsed);
}

/**
 * 旧形式(トップレベル license/featureFilter)を servers[0] に変換する。
 * id は "default" 固定にし、過去スナップショットとの対応を保つ。
 *
 * @param {Record<string, unknown>} source
 */
export function migrateSettings(source) {
  const picked = pickKnownKeys(source);
  if (picked.servers !== undefined) {
    return picked;
  }

  const legacyLicense = typeof source.license === "string" ? source.license.trim() : "";
  const legacyFilter = typeof source.featureFilter === "string" ? source.featureFilter.trim() : "";
  if (legacyLicense || legacyFilter) {
    picked.servers = [
      {
        id: DEFAULT_SERVER_ID,
        name: legacyLicense || "デフォルト",
        license: legacyLicense,
        featureFilter: legacyFilter,
      },
    ];
  }

  return picked;
}

/**
 * 既存設定に partial をマージして保存する。バリデーションエラー時は保存しない。
 *
 * @param {string} settingsPath
 * @param {Record<string, unknown>} partial
 * @returns {Record<string, unknown>} 保存後の設定
 */
export function saveSettings(settingsPath, partial) {
  const merged = { ...loadSettings(settingsPath), ...migrateSettings(partial) };
  const { errors, normalized } = validateSettings(merged);
  if (errors.length > 0) {
    throw new SettingsValidationError(errors);
  }

  mkdirSync(path.dirname(settingsPath), { recursive: true });
  const tempPath = `${settingsPath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  renameSync(tempPath, settingsPath);
  return normalized;
}

export class SettingsValidationError extends Error {
  /** @param {string[]} errors */
  constructor(errors) {
    super(`設定が不正です: ${errors.join(" / ")}`);
    this.name = "SettingsValidationError";
    this.errors = errors;
  }
}

/**
 * @param {Record<string, unknown>} settings
 * @returns {{ errors: string[], normalized: Record<string, unknown> }}
 */
export function validateSettings(settings) {
  const errors = [];
  const normalized = {};
  const input = migrateSettings(settings);

  if ("servers" in input) {
    const { serverErrors, servers } = validateServers(input.servers);
    errors.push(...serverErrors);
    normalized.servers = servers;
  }

  if ("lmutilPath" in input) {
    normalized.lmutilPath = String(input.lmutilPath ?? "").trim() || "lmutil";
  }

  if ("pollIntervalSeconds" in input) {
    const value = Number.parseInt(String(input.pollIntervalSeconds ?? ""), 10);
    if (!Number.isFinite(value) || value < 5) {
      errors.push("pollIntervalSeconds は 5 以上の整数で指定してください");
    } else {
      normalized.pollIntervalSeconds = value;
    }
  }

  if ("logDir" in input) {
    const logDir = String(input.logDir ?? "").trim();
    if (!logDir) {
      errors.push("logDir を空にはできません");
    } else {
      normalized.logDir = logDir;
    }
  }

  if ("includeRaw" in input) {
    normalized.includeRaw = input.includeRaw === true || input.includeRaw === "1" || /^true$/i.test(String(input.includeRaw));
  }

  if ("port" in input) {
    const value = Number.parseInt(String(input.port ?? ""), 10);
    if (!Number.isFinite(value) || value < 1 || value > MAX_PORT) {
      errors.push(`port は 1〜${MAX_PORT} の整数で指定してください`);
    } else {
      normalized.port = value;
    }
  }

  if ("host" in input) {
    const host = String(input.host ?? "").trim();
    if (!host) {
      errors.push("host を空にはできません");
    } else {
      normalized.host = host;
    }
  }

  return { errors, normalized };
}

/**
 * @param {unknown} value
 * @returns {{ serverErrors: string[], servers: object[] }}
 */
function validateServers(value) {
  const serverErrors = [];

  if (!Array.isArray(value)) {
    return { serverErrors: ["servers は配列で指定してください"], servers: [] };
  }

  const servers = [];
  const seenIds = new Set();

  value.forEach((entry, index) => {
    const label = `servers[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      serverErrors.push(`${label} はオブジェクトで指定してください`);
      return;
    }

    const license = String(entry.license ?? "").trim();
    if (!license) {
      serverErrors.push(`${label}: 接続先(license)は必須です`);
    } else if (!/^\d{1,5}@\S+$/.test(license) && !/^\S+$/.test(license)) {
      serverErrors.push(`${label}: license は port@host 形式(例: 27000@licsrv)またはライセンスファイルパスで指定してください`);
    }

    const featureFilter = String(entry.featureFilter ?? "").trim();
    if (featureFilter) {
      try {
        new RegExp(featureFilter);
      } catch (error) {
        serverErrors.push(`${label}: featureFilter が正規表現として不正です: ${error?.message ?? error}`);
      }
    }

    let id = String(entry.id ?? "").trim();
    if (!/^[\w-]{1,64}$/.test(id)) {
      id = generateServerId();
    }
    if (seenIds.has(id)) {
      serverErrors.push(`${label}: id "${id}" が重複しています`);
      return;
    }
    seenIds.add(id);

    servers.push({
      id,
      name: String(entry.name ?? "").trim() || license || id,
      license,
      featureFilter,
    });
  });

  return { serverErrors, servers };
}

function generateServerId() {
  return `srv-${randomBytes(4).toString("hex")}`;
}

/**
 * 監視対象サーバーのリストを決める。設定に servers があればそれを使い、
 * 無ければ環境変数(COMSOL_LICENSE 等)から単一サーバー構成を組み立てる。
 *
 * @param {Record<string, unknown>} settings 保存済み設定(マイグレーション済み)
 * @param {Record<string, string | undefined>} env .env 込みの解決済み環境変数
 * @returns {Array<{ id: string, name: string, license: string, featureFilter: string }>}
 */
export function resolveServers(settings, env = {}) {
  if (Array.isArray(settings.servers)) {
    return settings.servers.map((server) => ({
      id: String(server.id ?? DEFAULT_SERVER_ID),
      name: String(server.name ?? "").trim() || String(server.license ?? "").trim() || String(server.id ?? DEFAULT_SERVER_ID),
      license: String(server.license ?? "").trim(),
      featureFilter: String(server.featureFilter ?? "").trim(),
    }));
  }

  const license = stringOr(env.COMSOL_LICENSE, stringOr(env.LM_LICENSE_FILE, ""));
  const featureFilter = stringOr(env.FEATURE_FILTER, stringOr(env.COMSOL_FEATURE_FILTER, ""));
  return [
    {
      id: DEFAULT_SERVER_ID,
      name: license || "デフォルト",
      license,
      featureFilter,
    },
  ];
}

function stringOr(value, fallback) {
  const normalized = typeof value === "string" ? value.trim() : "";
  return normalized || fallback;
}

/**
 * 保存済み設定を config.js が解釈する env 形式のキーへ変換する。
 * サーバーリストは resolveServers 側で扱うためここには含めない。
 *
 * @param {Record<string, unknown>} settings
 * @returns {Record<string, string>}
 */
export function settingsToEnvOverrides(settings) {
  const overrides = {};
  const map = {
    lmutilPath: "LMUTIL_PATH",
    pollIntervalSeconds: "POLL_INTERVAL_SECONDS",
    logDir: "LOG_DIR",
    port: "PORT",
    host: "HOST",
  };

  for (const [key, envKey] of Object.entries(map)) {
    const value = settings[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      overrides[envKey] = String(value);
    }
  }

  if (settings.includeRaw !== undefined) {
    overrides.LOG_RAW = settings.includeRaw ? "1" : "0";
  }

  return overrides;
}

function pickKnownKeys(source) {
  const picked = {};
  for (const key of SETTINGS_KEYS) {
    if (source[key] !== undefined) {
      picked[key] = source[key];
    }
  }
  return picked;
}
