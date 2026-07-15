import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { aggregateUsage, historyToCsv, readSnapshotsInRange, userStats } from "../src/history.js";

function makeSnapshot(capturedAt, features) {
  const issued = features.reduce((sum, f) => sum + f.total, 0);
  const inUse = features.reduce((sum, f) => sum + f.used, 0);
  return {
    ok: true,
    capturedAt,
    totals: { featureCount: features.length, issued, inUse },
    features,
    errors: [],
  };
}

async function writeSnapshotLogs(entries) {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-history-"));
  const snapshotsDir = path.join(logDir, "snapshots");
  await mkdir(snapshotsDir, { recursive: true });

  const byDate = new Map();
  for (const snapshot of entries) {
    const date = snapshot.capturedAt.slice(0, 10);
    byDate.set(date, `${byDate.get(date) ?? ""}${JSON.stringify(snapshot)}\n`);
  }
  for (const [date, content] of byDate) {
    await writeFile(path.join(snapshotsDir, `${date}.jsonl`), content, "utf8");
  }

  return logDir;
}

const SAMPLE = [
  makeSnapshot("2026-07-01T09:00:00.000Z", [
    { name: "COMSOL", total: 4, used: 2, users: [{ user: "alice", host: "ws-01" }, { user: "bob", host: "ws-02" }] },
    { name: "CFD", total: 2, used: 1, users: [{ user: "alice", host: "ws-01" }] },
  ]),
  makeSnapshot("2026-07-01T10:00:00.000Z", [
    { name: "COMSOL", total: 4, used: 4, users: [] },
    { name: "CFD", total: 2, used: 0, users: [] },
  ]),
  makeSnapshot("2026-07-02T09:00:00.000Z", [
    { name: "COMSOL", total: 4, used: 1, users: [{ user: "alice", host: "ws-01" }] },
  ]),
  makeSnapshot("2026-08-01T09:00:00.000Z", [
    { name: "COMSOL", total: 4, used: 3, users: [] },
  ]),
];

test("readSnapshotsInRange returns snapshots inside the range in order", async () => {
  const logDir = await writeSnapshotLogs(SAMPLE);

  const snapshots = await readSnapshotsInRange({ logDir, from: "2026-07-01", to: "2026-07-31" });

  assert.equal(snapshots.length, 3);
  assert.equal(snapshots[0].capturedAt, "2026-07-01T09:00:00.000Z");
  assert.equal(snapshots.at(-1).capturedAt, "2026-07-02T09:00:00.000Z");
});

test("readSnapshotsInRange validates date parameters", async () => {
  const logDir = await writeSnapshotLogs(SAMPLE);

  await assert.rejects(() => readSnapshotsInRange({ logDir, from: "07/01", to: "2026-07-31" }), /YYYY-MM-DD/);
  await assert.rejects(() => readSnapshotsInRange({ logDir, from: "2026-07-31", to: "2026-07-01" }), /以前の日付/);
});

test("readSnapshotsInRange returns empty array when no logs exist", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-history-empty-"));
  assert.deepEqual(await readSnapshotsInRange({ logDir, from: "2026-07-01", to: "2026-07-02" }), []);
});

test("aggregateUsage aggregates by day with per-feature stats", () => {
  const { unit, buckets } = aggregateUsage(SAMPLE.slice(0, 3), { unit: "day" });

  assert.equal(unit, "day");
  assert.equal(buckets.length, 2);

  const day1 = buckets[0];
  assert.equal(day1.key, "2026-07-01");
  assert.equal(day1.samples, 2);
  assert.equal(day1.avgInUse, 3.5);
  assert.equal(day1.peakInUse, 4);

  const comsol = day1.features.find((f) => f.name === "COMSOL");
  assert.equal(comsol.avgUsed, 3);
  assert.equal(comsol.peakUsed, 4);
  assert.equal(comsol.avgUtilization, 75);
});

test("aggregateUsage supports week and month units", () => {
  const week = aggregateUsage(SAMPLE, { unit: "week" });
  assert.deepEqual(week.buckets.map((b) => b.key), ["2026-W27", "2026-W31"]);

  const month = aggregateUsage(SAMPLE, { unit: "month" });
  assert.deepEqual(month.buckets.map((b) => b.key), ["2026-07", "2026-08"]);
});

test("aggregateUsage rejects unknown units", () => {
  assert.throws(() => aggregateUsage(SAMPLE, { unit: "year" }), /day\/week\/month/);
});

test("userStats estimates hours from sample counts", () => {
  const stats = userStats(SAMPLE.slice(0, 3), 60 * 60 * 1000);

  assert.equal(stats.estimatedSecondsPerSample, 3600);
  const alice = stats.users.find((u) => u.key === "alice@ws-01");
  assert.equal(alice.estimatedHours, 3);
  assert.deepEqual(
    alice.features.map((f) => f.name),
    ["COMSOL", "CFD"],
  );
  assert.equal(stats.users[0].key, "alice@ws-01");
});

test("historyToCsv produces a header plus one row per feature", () => {
  const csv = historyToCsv(SAMPLE.slice(0, 1));
  const lines = csv.trim().split("\n");

  assert.equal(lines[0], "captured_at,ok,feature,total,used,user_count,users,messages,server");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^2026-07-01T09:00:00.000Z,true,COMSOL,4,2,2,alice@ws-01;bob@ws-02,/);
});
