import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { MonitorPool } from "../src/monitorPool.js";

const LMSTAT_OUTPUT = (name, used, total) =>
  `Users of ${name}:  (Total of ${total} licenses issued;  Total of ${used} licenses in use)\n`;

function makePool(logDir) {
  const calls = [];
  const pool = new MonitorPool({
    servers: [
      { id: "srv-a", name: "本社", license: "27000@a", featurePattern: null, runner: { lmutilPath: "lmutil", license: "27000@a" } },
      { id: "srv-b", name: "拠点B", license: "27001@b", featurePattern: null, runner: { lmutilPath: "lmutil", license: "27001@b" } },
    ],
    logDir,
    pollIntervalMs: 60_000,
    runLmstatFn: async (runnerConfig) => {
      calls.push(runnerConfig.license);
      const isA = runnerConfig.license === "27000@a";
      return {
        ok: true,
        file: "lmutil",
        args: [],
        stdout: isA ? LMSTAT_OUTPUT("COMSOL", 2, 4) : LMSTAT_OUTPUT("CFD", 1, 2),
        stderr: "",
        exitCode: 0,
        signal: null,
        error: "",
      };
    },
    now: () => "2026-07-08T01:00:00.000Z",
  });
  return { pool, calls };
}

test("MonitorPool collects all servers and stamps server metadata", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-pool-"));
  const { pool, calls } = makePool(logDir);

  const snapshots = await pool.collect();

  assert.equal(snapshots.length, 2);
  assert.deepEqual(calls.sort(), ["27000@a", "27001@b"]);
  assert.equal(snapshots[0].serverId, "srv-a");
  assert.equal(snapshots[0].serverName, "本社");
  assert.equal(snapshots[1].serverId, "srv-b");
  assert.equal(snapshots[0].features[0].name, "COMSOL");

  const jsonl = await readFile(path.join(logDir, "snapshots", "2026-07-08.jsonl"), "utf8");
  const lines = jsonl.trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(lines.map((line) => line.serverId).sort(), ["srv-a", "srv-b"]);

  const csv = await readFile(path.join(logDir, "usage.csv"), "utf8");
  assert.match(csv.split("\n")[0], /,server$/);
  assert.match(csv, /本社/);
});

test("MonitorPool collects a single server by id and rejects unknown ids", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-pool-"));
  const { pool } = makePool(logDir);

  const snapshots = await pool.collect("srv-b");
  assert.equal(snapshots.length, 1);
  assert.equal(snapshots[0].serverId, "srv-b");

  await assert.rejects(() => pool.collect("srv-missing"), /登録されていません/);
});

test("MonitorPool exposes currents per server and start/stop state", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-pool-"));
  const { pool } = makePool(logDir);

  assert.equal(pool.isRunning(), false);
  assert.equal(pool.defaultServerId, "srv-a");

  const before = pool.currents();
  assert.equal(before.length, 2);
  assert.equal(before[0].snapshot, null);
  assert.equal(before[1].server.name, "拠点B");

  await pool.collect();
  const after = pool.currents();
  assert.equal(after[0].snapshot.serverId, "srv-a");
  assert.equal(after[1].snapshot.totals.inUse, 1);

  pool.start();
  assert.equal(pool.isRunning(), true);
  pool.stop();
  assert.equal(pool.isRunning(), false);
});
