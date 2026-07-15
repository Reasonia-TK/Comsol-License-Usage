import { constants as fsConstants } from "node:fs";
import { access, appendFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

export const CSV_HEADER = "captured_at,ok,feature,total,used,user_count,users,messages,server\n";

/**
 * @param {{ logDir: string, snapshot: object }} params
 */
export async function appendSnapshotLog({ logDir, snapshot }) {
  const snapshotsDir = path.join(logDir, "snapshots");
  await mkdir(snapshotsDir, { recursive: true });

  const date = snapshotDate(snapshot);
  const snapshotPath = path.join(snapshotsDir, `${date}.jsonl`);
  const csvPath = path.join(logDir, "usage.csv");

  await appendFile(snapshotPath, `${JSON.stringify(snapshot)}\n`, "utf8");
  await ensureCsvHeader(csvPath);
  await appendFile(csvPath, snapshotToCsv(snapshot), "utf8");

  return { snapshotPath, csvPath };
}

/**
 * @param {{ logDir: string, limit?: number }} params
 */
export async function readRecentSnapshots({ logDir, limit = 100 }) {
  const snapshotsDir = path.join(logDir, "snapshots");
  const max = Math.max(1, Number.parseInt(String(limit), 10) || 100);

  try {
    const files = (await readdir(snapshotsDir))
      .filter((name) => name.endsWith(".jsonl"))
      .sort()
      .reverse();
    const snapshots = [];

    for (const file of files) {
      const content = await readFile(path.join(snapshotsDir, file), "utf8");
      const lines = content.trim().split(/\r?\n/).filter(Boolean).reverse();
      for (const line of lines) {
        snapshots.push(JSON.parse(line));
        if (snapshots.length >= max) {
          return snapshots;
        }
      }
    }

    return snapshots;
  } catch (error) {
    if (error?.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

async function ensureCsvHeader(csvPath) {
  try {
    const info = await stat(csvPath);
    if (info.size > 0) {
      return;
    }
  } catch (error) {
    if (error?.code !== "ENOENT") {
      throw error;
    }
    await mkdir(path.dirname(csvPath), { recursive: true });
  }

  try {
    await access(csvPath, fsConstants.F_OK);
  } catch {
    await appendFile(csvPath, CSV_HEADER, "utf8");
    return;
  }

  await appendFile(csvPath, CSV_HEADER, "utf8");
}

function snapshotDate(snapshot) {
  const capturedAt = typeof snapshot.capturedAt === "string" ? snapshot.capturedAt : new Date().toISOString();
  return capturedAt.slice(0, 10);
}

export function snapshotToCsv(snapshot) {
  const features = Array.isArray(snapshot.features) && snapshot.features.length > 0 ? snapshot.features : [null];
  return features
    .map((feature) => {
      const users = feature?.users?.map((user) => `${user.user}@${user.host}`).join(";") ?? "";
      const messages = Array.isArray(snapshot.errors) ? snapshot.errors.join("; ") : "";
      return [
        snapshot.capturedAt ?? "",
        String(Boolean(snapshot.ok)),
        feature?.name ?? "",
        String(feature?.total ?? 0),
        String(feature?.used ?? 0),
        String(feature?.users?.length ?? 0),
        users,
        messages,
        snapshot.serverName ?? "",
      ]
        .map(csvEscape)
        .join(",");
    })
    .join("\n")
    .concat("\n");
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
