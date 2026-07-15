import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer as createNodeServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readRecentSnapshots } from "./logger.js";
import { normalizeAppConfig, publicConfig } from "./config.js";
import { aggregateUsage, aggregateUsageAcrossServers, historyToCsv, readSnapshotsInRange, userStats } from "./history.js";
import { SettingsValidationError, loadSettings, saveSettings } from "./settingsStore.js";

const ROOT_DIR = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC_DIR = path.join(ROOT_DIR, "public");

const CONTENT_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
]);

export function createAppServer({ config, pool, reloadConfig }) {
  const reload = reloadConfig ?? (() => normalizeAppConfig(process.env, process.cwd(), { settingsPath: config.settingsPath }));

  return createNodeServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

      if (url.pathname === "/api/status" && request.method === "GET") {
        return sendJson(response, {
          running: pool.isRunning(),
          servers: pool.currents().map(({ server, snapshot }) => ({
            ...server,
            ok: snapshot?.ok ?? false,
            current: snapshot,
          })),
          config: publicConfig(config),
        });
      }

      if (url.pathname === "/api/current" && request.method === "GET") {
        const serverId = url.searchParams.get("server");
        if (serverId && serverId !== "all") {
          const entry = pool.currents().find(({ server }) => server.id === serverId);
          if (!entry) {
            throw new RangeError(`server "${serverId}" は登録されていません`);
          }
          return sendJson(response, entry.snapshot);
        }
        return sendJson(response, pool.currents());
      }

      if (url.pathname === "/api/history" && request.method === "GET") {
        const limit = Number.parseInt(url.searchParams.get("limit") ?? "100", 10);
        const history = await readRecentSnapshots({ logDir: config.logDir, limit });
        return sendJson(response, filterByServer(history, url, pool));
      }

      if (url.pathname === "/api/history/range" && request.method === "GET") {
        const snapshots = await readSnapshotsInRangeParams(url, config);
        return sendJson(response, filterByServer(snapshots, url, pool));
      }

      if (url.pathname === "/api/history/aggregate" && request.method === "GET") {
        const snapshots = filterByServer(await readSnapshotsInRangeParams(url, config), url, pool);
        const unit = url.searchParams.get("unit") ?? "day";
        const serverParam = url.searchParams.get("server") ?? "all";
        if (serverParam === "all") {
          return sendJson(
            response,
            aggregateUsageAcrossServers(snapshots, {
              unit,
              defaultServerId: pool.defaultServerId ?? "default",
              serverNames: serverNameMap(pool),
            }),
          );
        }
        return sendJson(response, aggregateUsage(snapshots, { unit }));
      }

      if (url.pathname === "/api/history/users" && request.method === "GET") {
        let snapshots = filterByServer(await readSnapshotsInRangeParams(url, config), url, pool);
        const serverParam = url.searchParams.get("server") ?? "all";
        if (serverParam === "all") {
          snapshots = prefixFeaturesWithServer(snapshots, pool);
        }
        return sendJson(response, userStats(snapshots, config.pollIntervalMs));
      }

      if (url.pathname === "/api/history/export" && request.method === "GET") {
        const from = url.searchParams.get("from") ?? "";
        const to = url.searchParams.get("to") ?? "";
        const snapshots = filterByServer(await readSnapshotsInRange({ logDir: config.logDir, from, to }), url, pool);
        response.writeHead(200, {
          "content-type": "text/csv; charset=utf-8",
          "content-disposition": `attachment; filename="license-usage_${from}_${to}.csv"`,
          "cache-control": "no-store",
        });
        return response.end(historyToCsv(snapshots));
      }

      if (url.pathname === "/api/config" && request.method === "GET") {
        return sendJson(response, {
          settings: loadSettings(config.settingsPath),
          effective: publicConfig(config),
          settingsPath: config.settingsPath,
        });
      }

      if (url.pathname === "/api/config" && request.method === "PUT") {
        const body = await readJsonBody(request);
        const saved = saveSettings(config.settingsPath, body);
        const restartRequired = applyConfig({ config, pool, reload });
        return sendJson(response, {
          ok: true,
          settings: saved,
          effective: publicConfig(config),
          restartRequired,
        });
      }

      if (url.pathname === "/api/collect" && request.method === "POST") {
        const serverId = url.searchParams.get("server");
        const snapshots = await pool.collect(serverId && serverId !== "all" ? serverId : undefined);
        return sendJson(response, snapshots);
      }

      if (request.method !== "GET") {
        return sendText(response, 405, "Method Not Allowed");
      }

      return await serveStatic(url.pathname, response);
    } catch (error) {
      if (error instanceof SettingsValidationError) {
        return sendJson(response, { ok: false, error: error.message, errors: error.errors }, 400);
      }
      if (error instanceof RangeError) {
        return sendJson(response, { ok: false, error: error.message }, 400);
      }
      return sendJson(response, { ok: false, error: error?.message ?? String(error) }, 500);
    }
  });
}

async function readSnapshotsInRangeParams(url, config) {
  const from = url.searchParams.get("from") ?? "";
  const to = url.searchParams.get("to") ?? "";
  return readSnapshotsInRange({ logDir: config.logDir, from, to });
}

/**
 * ?server=<id|all> でスナップショットを絞り込む。serverId を持たない
 * 旧形式のスナップショットは先頭(デフォルト)サーバーのものとして扱う。
 */
function filterByServer(snapshots, url, pool) {
  const serverParam = url.searchParams.get("server");
  if (!serverParam || serverParam === "all") {
    return snapshots;
  }
  const defaultServerId = pool.defaultServerId ?? "default";
  return snapshots.filter((snapshot) => (snapshot.serverId ?? defaultServerId) === serverParam);
}

function serverNameMap(pool) {
  return new Map(pool.servers.map((server) => [server.id, server.name]));
}

/**
 * 全サーバー横断のユーザー統計向けに、Feature 名へ「サーバー名: 」を接頭する。
 */
function prefixFeaturesWithServer(snapshots, pool) {
  const names = serverNameMap(pool);
  const defaultServerId = pool.defaultServerId ?? "default";
  const distinct = new Set(snapshots.map((snapshot) => snapshot.serverId ?? defaultServerId));
  if (distinct.size <= 1) {
    return snapshots;
  }

  return snapshots.map((snapshot) => {
    const serverId = snapshot.serverId ?? defaultServerId;
    const serverName = snapshot.serverName ?? names.get(serverId) ?? serverId;
    return {
      ...snapshot,
      features: (snapshot.features ?? []).map((feature) => ({ ...feature, name: `${serverName}: ${feature.name}` })),
    };
  });
}

async function readJsonBody(request, maxBytes = 64 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new RangeError("リクエストボディが大きすぎます");
    }
    chunks.push(chunk);
  }

  const text = Buffer.concat(chunks).toString("utf8");
  try {
    const parsed = JSON.parse(text || "{}");
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new RangeError("リクエストボディは JSON オブジェクトで指定してください");
    }
    return parsed;
  } catch (error) {
    if (error instanceof RangeError) {
      throw error;
    }
    throw new RangeError(`リクエストボディの JSON が不正です: ${error?.message ?? error}`);
  }
}

/**
 * 保存済み設定を再読込して稼働中の config/pool に反映する。
 * port/host の変更のみ再起動が必要(戻り値 restartRequired)。
 */
function applyConfig({ config, pool, reload }) {
  const next = reload();
  const restartRequired = next.port !== config.port || next.host !== config.host;

  config.logDir = next.logDir;
  config.pollIntervalMs = next.pollIntervalMs;
  config.servers = next.servers;
  config.featurePattern = next.featurePattern;
  config.featurePatternText = next.featurePatternText;
  config.includeRaw = next.includeRaw;
  config.runner = next.runner;

  pool.reconfigure({
    servers: next.servers,
    logDir: next.logDir,
    pollIntervalMs: next.pollIntervalMs,
    includeRaw: next.includeRaw,
  });

  return restartRequired;
}

export function startHttpServer({ config, pool }) {
  const server = createAppServer({ config, pool });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}

async function serveStatic(requestPath, response) {
  const relative = requestPath === "/" ? "index.html" : requestPath.slice(1);
  const filePath = path.normalize(path.join(PUBLIC_DIR, relative));
  const resolvedRelative = path.relative(PUBLIC_DIR, filePath);
  if (resolvedRelative.startsWith("..") || path.isAbsolute(resolvedRelative)) {
    return sendText(response, 403, "Forbidden");
  }

  try {
    await readFile(filePath);
  } catch {
    return sendText(response, 404, "Not Found");
  }

  const contentType = CONTENT_TYPES.get(path.extname(filePath)) ?? "application/octet-stream";
  response.writeHead(200, { "content-type": contentType, "cache-control": "no-store" });
  createReadStream(filePath).pipe(response);
}

function sendJson(response, body, status = 200) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(body));
}

function sendText(response, status, body) {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
  response.end(body);
}
