import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { normalizeAppConfig } from "../src/config.js";
import { MonitorPool } from "../src/monitorPool.js";
import { createAppServer } from "../src/server.js";

const SERVERS = [
  { id: "srv-a", name: "本社", license: "27000@a", featurePattern: null, runner: { lmutilPath: "lmutil", license: "27000@a" } },
  { id: "srv-b", name: "拠点B", license: "27001@b", featurePattern: null, runner: { lmutilPath: "lmutil", license: "27001@b" } },
];

function fakeRunLmstat(runnerConfig) {
  const isA = runnerConfig.license === "27000@a";
  return Promise.resolve({
    ok: true,
    file: "lmutil",
    args: [],
    stdout: isA
      ? "Users of COMSOL:  (Total of 4 licenses issued;  Total of 2 licenses in use)\n"
      : "Users of CFD:  (Total of 2 licenses issued;  Total of 1 licenses in use)\n",
    stderr: "",
    exitCode: 0,
    signal: null,
    error: "",
  });
}

function makePool(logDir, servers = SERVERS) {
  return new MonitorPool({
    servers,
    logDir,
    pollIntervalMs: 60_000,
    runLmstatFn: fakeRunLmstat,
    now: () => "2026-07-08T01:00:00.000Z",
  });
}

function makeConfig(logDir) {
  return {
    host: "127.0.0.1",
    port: 0,
    logDir,
    pollIntervalMs: 60_000,
    featurePatternText: "",
    includeRaw: false,
    runner: { lmutilPath: "lmutil", license: "27000@a", timeoutMs: 15_000 },
    servers: SERVERS,
  };
}

async function startServer(options) {
  const server = createAppServer(options);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test("createAppServer exposes per-server status and collect APIs", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-license-server-"));
  const pool = makePool(logDir);
  const { server, base } = await startServer({ config: makeConfig(logDir), pool });

  try {
    const collected = await fetchJson(`${base}/api/collect`, { method: "POST" });
    assert.equal(collected.length, 2);

    const status = await fetchJson(`${base}/api/status`);
    assert.equal(status.servers.length, 2);
    assert.equal(status.servers[0].id, "srv-a");
    assert.equal(status.servers[0].ok, true);
    assert.equal(status.servers[0].current.features[0].name, "COMSOL");
    assert.equal(status.servers[1].current.totals.inUse, 1);

    const single = await fetchJson(`${base}/api/collect?server=srv-b`, { method: "POST" });
    assert.equal(single.length, 1);
    assert.equal(single[0].serverId, "srv-b");

    const currentB = await fetchJson(`${base}/api/current?server=srv-b`);
    assert.equal(currentB.serverId, "srv-b");

    const unknown = await fetch(`${base}/api/collect?server=nope`, { method: "POST" });
    assert.equal(unknown.status, 400);
  } finally {
    server.close();
  }
});

test("history endpoints filter by server and aggregate across servers", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-license-server-"));
  const snapshotsDir = path.join(logDir, "snapshots");
  await mkdir(snapshotsDir, { recursive: true });

  const legacy = {
    ok: true,
    capturedAt: "2026-07-01T09:00:00.000Z",
    totals: { featureCount: 1, issued: 4, inUse: 2 },
    features: [{ name: "COMSOL", total: 4, used: 2, users: [{ user: "alice", host: "ws-01" }] }],
    errors: [],
  };
  const tagged = {
    ...legacy,
    capturedAt: "2026-07-01T09:01:00.000Z",
    serverId: "srv-b",
    serverName: "拠点B",
    totals: { featureCount: 1, issued: 2, inUse: 1 },
    features: [{ name: "CFD", total: 2, used: 1, users: [{ user: "bob", host: "ws-02" }] }],
  };
  await writeFile(
    path.join(snapshotsDir, "2026-07-01.jsonl"),
    `${JSON.stringify(legacy)}\n${JSON.stringify(tagged)}\n`,
    "utf8",
  );

  const pool = makePool(logDir);
  const { server, base } = await startServer({ config: makeConfig(logDir), pool });

  try {
    const all = await fetchJson(`${base}/api/history/range?from=2026-07-01&to=2026-07-01`);
    assert.equal(all.length, 2);

    // serverId の無い旧スナップショットは先頭サーバー (srv-a) 扱い
    const onlyA = await fetchJson(`${base}/api/history/range?from=2026-07-01&to=2026-07-01&server=srv-a`);
    assert.equal(onlyA.length, 1);
    assert.equal(onlyA[0].features[0].name, "COMSOL");

    const onlyB = await fetchJson(`${base}/api/history/range?from=2026-07-01&to=2026-07-01&server=srv-b`);
    assert.equal(onlyB.length, 1);

    const aggregate = await fetchJson(`${base}/api/history/aggregate?from=2026-07-01&to=2026-07-01&unit=day`);
    assert.equal(aggregate.buckets.length, 1);
    assert.equal(aggregate.buckets[0].avgInUse, 3); // 2 (srv-a) + 1 (srv-b)
    assert.equal(aggregate.buckets[0].peakInUse, 3);
    const featureNames = aggregate.buckets[0].features.map((f) => f.name).sort();
    assert.deepEqual(featureNames, ["拠点B: CFD", "本社: COMSOL"]);

    const aggregateB = await fetchJson(`${base}/api/history/aggregate?from=2026-07-01&to=2026-07-01&unit=day&server=srv-b`);
    assert.equal(aggregateB.buckets[0].avgInUse, 1);
    assert.equal(aggregateB.buckets[0].features[0].name, "CFD");

    const users = await fetchJson(`${base}/api/history/users?from=2026-07-01&to=2026-07-01`);
    const alice = users.users.find((u) => u.key === "alice@ws-01");
    assert.equal(alice.features[0].name, "本社: COMSOL");

    const exported = await fetch(`${base}/api/history/export?from=2026-07-01&to=2026-07-01&server=srv-b`);
    const csv = await exported.text();
    assert.match(csv, /CFD/);
    assert.doesNotMatch(csv, /COMSOL/);
  } finally {
    server.close();
  }
});

test("createAppServer reads and updates multi-server settings via /api/config", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "comsol-license-server-"));
  const settingsPath = path.join(cwd, "data", "config.json");
  const config = normalizeAppConfig({}, cwd, { settingsPath });
  const pool = new MonitorPool({
    servers: config.servers,
    logDir: config.logDir,
    pollIntervalMs: config.pollIntervalMs,
    runLmstatFn: fakeRunLmstat,
  });
  pool.start();

  const { server, base } = await startServer({
    config,
    pool,
    reloadConfig: () => normalizeAppConfig({}, cwd, { settingsPath }),
  });

  try {
    const initial = await fetchJson(`${base}/api/config`);
    assert.deepEqual(initial.settings, {});
    assert.equal(initial.effective.servers.length, 1);
    assert.equal(initial.effective.servers[0].id, "default");

    const updated = await fetchJson(`${base}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        servers: [
          { id: "srv-a", name: "本社", license: "27000@a" },
          { name: "拠点B", license: "27001@b", featureFilter: "^CFD" },
        ],
        pollIntervalSeconds: 30,
      }),
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.effective.servers.length, 2);
    assert.equal(updated.effective.servers[0].name, "本社");
    assert.match(updated.settings.servers[1].id, /^srv-[0-9a-f]{8}$/);

    assert.equal(pool.entries.length, 2);
    assert.equal(pool.isRunning(), true);
    assert.equal(pool.entries[1].server.runner.license, "27001@b");
    assert.equal(pool.pollIntervalMs, 30_000);

    const invalid = await fetch(`${base}/api/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ servers: [{ name: "接続先なし" }] }),
    });
    assert.equal(invalid.status, 400);
    const invalidBody = await invalid.json();
    assert.match(invalidBody.error, /license/);
  } finally {
    pool.stop();
    server.close();
  }
});

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  assert.equal(response.ok, true, `${url} -> ${response.status}`);
  return await response.json();
}
