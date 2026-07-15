import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

import { CSV_HEADER, snapshotToCsv } from "./logger.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 日付単位の JSONL (snapshots/YYYY-MM-DD.jsonl) から期間内のスナップショットを
 * 古い順で読み出す。from/to は YYYY-MM-DD(両端含む)。
 *
 * @param {{ logDir: string, from: string, to: string }} params
 */
export async function readSnapshotsInRange({ logDir, from, to }) {
  assertDate(from, "from");
  assertDate(to, "to");
  if (from > to) {
    throw new RangeError(`from (${from}) は to (${to}) 以前の日付を指定してください`);
  }

  const snapshotsDir = path.join(logDir, "snapshots");
  let files;
  try {
    files = await readdir(snapshotsDir);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  }

  const targets = files
    .filter((name) => name.endsWith(".jsonl"))
    .filter((name) => {
      const date = name.slice(0, -".jsonl".length);
      return DATE_PATTERN.test(date) && date >= from && date <= to;
    })
    .sort();

  const snapshots = [];
  for (const file of targets) {
    const content = await readFile(path.join(snapshotsDir, file), "utf8");
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) {
        continue;
      }
      try {
        snapshots.push(JSON.parse(line));
      } catch {
        // 壊れた行は読み飛ばす(ロギング継続性を優先)
      }
    }
  }

  return snapshots;
}

/**
 * スナップショット列を day/week/month 単位に集計する。
 *
 * @param {object[]} snapshots
 * @param {{ unit?: "day" | "week" | "month" }} [options]
 * @returns {{ unit: string, buckets: object[] }}
 */
export function aggregateUsage(snapshots, { unit = "day" } = {}) {
  if (!["day", "week", "month"].includes(unit)) {
    throw new RangeError(`unit は day/week/month のいずれかを指定してください (受領値: ${unit})`);
  }

  const buckets = new Map();

  for (const snapshot of snapshots) {
    const date = snapshotDateString(snapshot);
    if (!date) {
      continue;
    }

    const key = bucketKey(date, unit);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { key, samples: 0, sumInUse: 0, sumIssued: 0, peakInUse: 0, features: new Map() };
      buckets.set(key, bucket);
    }

    const inUse = snapshot?.totals?.inUse ?? 0;
    const issued = snapshot?.totals?.issued ?? 0;
    bucket.samples += 1;
    bucket.sumInUse += inUse;
    bucket.sumIssued += issued;
    bucket.peakInUse = Math.max(bucket.peakInUse, inUse);

    for (const feature of snapshot?.features ?? []) {
      let entry = bucket.features.get(feature.name);
      if (!entry) {
        entry = { name: feature.name, samples: 0, sumUsed: 0, peakUsed: 0, total: 0 };
        bucket.features.set(feature.name, entry);
      }
      entry.samples += 1;
      entry.sumUsed += feature.used ?? 0;
      entry.peakUsed = Math.max(entry.peakUsed, feature.used ?? 0);
      entry.total = Math.max(entry.total, feature.total ?? 0);
    }
  }

  const result = [...buckets.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((bucket) => ({
      key: bucket.key,
      samples: bucket.samples,
      avgInUse: round2(bucket.sumInUse / bucket.samples),
      avgIssued: round2(bucket.sumIssued / bucket.samples),
      peakInUse: bucket.peakInUse,
      avgUtilization: bucket.sumIssued > 0 ? round2((bucket.sumInUse / bucket.sumIssued) * 100) : 0,
      features: [...bucket.features.values()]
        .map((entry) => ({
          name: entry.name,
          total: entry.total,
          avgUsed: round2(entry.sumUsed / entry.samples),
          peakUsed: entry.peakUsed,
          avgUtilization: entry.total > 0 ? round2((entry.sumUsed / entry.samples / entry.total) * 100) : 0,
        }))
        .sort((a, b) => b.avgUsed - a.avgUsed),
    }));

  return { unit, buckets: result };
}

/**
 * 複数サーバーのスナップショットをサーバーごとに集計してからバケット単位で合算する。
 * ポーリング時刻はサーバー間で同期していないため、peakInUse は各サーバーの
 * ピークの和(=同時最大の上限近似)になる。Feature 名には「サーバー名: 」を接頭する。
 *
 * @param {object[]} snapshots
 * @param {{ unit?: string, defaultServerId?: string, serverNames?: Map<string, string> }} [options]
 */
export function aggregateUsageAcrossServers(snapshots, { unit = "day", defaultServerId = "default", serverNames = new Map() } = {}) {
  const byServer = new Map();
  for (const snapshot of snapshots) {
    const serverId = snapshot.serverId ?? defaultServerId;
    let list = byServer.get(serverId);
    if (!list) {
      list = [];
      byServer.set(serverId, list);
    }
    list.push(snapshot);
  }

  if (byServer.size <= 1) {
    return aggregateUsage(snapshots, { unit });
  }

  const merged = new Map();
  for (const [serverId, list] of byServer) {
    const serverName = serverNames.get(serverId) ?? list.find((s) => s.serverName)?.serverName ?? serverId;
    const { buckets } = aggregateUsage(list, { unit });
    for (const bucket of buckets) {
      let entry = merged.get(bucket.key);
      if (!entry) {
        entry = { key: bucket.key, samples: 0, avgInUse: 0, avgIssued: 0, peakInUse: 0, features: [] };
        merged.set(bucket.key, entry);
      }
      entry.samples += bucket.samples;
      entry.avgInUse = round2(entry.avgInUse + bucket.avgInUse);
      entry.avgIssued = round2(entry.avgIssued + bucket.avgIssued);
      entry.peakInUse += bucket.peakInUse;
      entry.features.push(...bucket.features.map((feature) => ({ ...feature, name: `${serverName}: ${feature.name}` })));
    }
  }

  const buckets = [...merged.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((entry) => ({
      key: entry.key,
      samples: entry.samples,
      avgInUse: entry.avgInUse,
      avgIssued: entry.avgIssued,
      peakInUse: entry.peakInUse,
      avgUtilization: entry.avgIssued > 0 ? round2((entry.avgInUse / entry.avgIssued) * 100) : 0,
      features: entry.features.sort((a, b) => b.avgUsed - a.avgUsed),
    }));

  return { unit, buckets };
}

/**
 * user@host 別の概算利用統計。「スナップショット出現回数 × ポーリング間隔」で
 * 利用時間を近似する(実際のチェックアウト時間の粒度はポーリング間隔に依存)。
 *
 * @param {object[]} snapshots
 * @param {number} pollIntervalMs
 * @returns {{ users: object[], sampleCount: number, estimatedSecondsPerSample: number }}
 */
export function userStats(snapshots, pollIntervalMs) {
  const secondsPerSample = Math.max(1, Math.round((pollIntervalMs || 60_000) / 1000));
  const users = new Map();

  for (const snapshot of snapshots) {
    for (const feature of snapshot?.features ?? []) {
      for (const user of feature?.users ?? []) {
        const key = `${user.user}@${user.host}`;
        let entry = users.get(key);
        if (!entry) {
          entry = { key, user: user.user, host: user.host, samples: 0, features: new Map() };
          users.set(key, entry);
        }
        entry.samples += 1;
        entry.features.set(feature.name, (entry.features.get(feature.name) ?? 0) + 1);
      }
    }
  }

  const ranked = [...users.values()]
    .map((entry) => ({
      key: entry.key,
      user: entry.user,
      host: entry.host,
      estimatedHours: round2((entry.samples * secondsPerSample) / 3600),
      features: [...entry.features.entries()]
        .map(([name, samples]) => ({ name, estimatedHours: round2((samples * secondsPerSample) / 3600) }))
        .sort((a, b) => b.estimatedHours - a.estimatedHours),
    }))
    .sort((a, b) => b.estimatedHours - a.estimatedHours || a.key.localeCompare(b.key));

  return { users: ranked, sampleCount: snapshots.length, estimatedSecondsPerSample: secondsPerSample };
}

/**
 * 期間切り出しの CSV を生成する(既存 usage.csv と同じ列構成)。
 *
 * @param {object[]} snapshots
 */
export function historyToCsv(snapshots) {
  return CSV_HEADER + snapshots.map((snapshot) => snapshotToCsv(snapshot)).join("");
}

function bucketKey(date, unit) {
  if (unit === "day") {
    return date;
  }
  if (unit === "month") {
    return date.slice(0, 7);
  }
  return isoWeekKey(date);
}

function isoWeekKey(date) {
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayOfWeek);
  const isoYear = utc.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((utc - yearStart) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

function snapshotDateString(snapshot) {
  const capturedAt = snapshot?.capturedAt;
  if (typeof capturedAt !== "string" || !DATE_PATTERN.test(capturedAt.slice(0, 10))) {
    return null;
  }
  return capturedAt.slice(0, 10);
}

function assertDate(value, label) {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw new RangeError(`${label} は YYYY-MM-DD 形式で指定してください (受領値: ${value ?? "(なし)"})`);
  }
}

function round2(value) {
  return Math.round(value * 100) / 100;
}
