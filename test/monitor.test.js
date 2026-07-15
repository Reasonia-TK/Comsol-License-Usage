import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { readRecentSnapshots } from "../src/logger.js";
import { LicenseMonitor } from "../src/monitor.js";

test("LicenseMonitor collects lmstat output and appends snapshot history", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-license-monitor-"));
  const output = `Users of COMSOL:  (Total of 4 licenses issued;  Total of 1 license in use)

  "COMSOL" v6.200, vendor: MLM
  floating license

    alice workstation1 display (v6.200) (licsrv/27000 101), start Fri 7/3 9:12`;

  const monitor = new LicenseMonitor({
    runnerConfig: {},
    logDir,
    pollIntervalMs: 60_000,
    now: () => "2026-07-03T01:15:00.000Z",
    runLmstatFn: async () => ({
      ok: true,
      stdout: output,
      stderr: "",
      exitCode: 0,
    }),
  });

  const snapshot = await monitor.collect();
  const history = await readRecentSnapshots({ logDir, limit: 1 });

  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.totals.inUse, 1);
  assert.equal(history[0].capturedAt, "2026-07-03T01:15:00.000Z");
});

test("LicenseMonitor turns lmutil failures into logged error snapshots", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-license-monitor-"));
  const monitor = new LicenseMonitor({
    runnerConfig: {},
    logDir,
    pollIntervalMs: 60_000,
    now: () => "2026-07-03T01:16:00.000Z",
    runLmstatFn: async () => ({
      ok: false,
      stdout: "",
      stderr: "Cannot connect to license server",
      error: "",
      exitCode: 1,
    }),
  });

  const snapshot = await monitor.collect();

  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.features.length, 0);
  assert.match(snapshot.errors.join(" "), /Cannot connect to license server/);
});

test("LicenseMonitor parses stdout and still reports stderr diagnostics", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-license-monitor-"));
  const monitor = new LicenseMonitor({
    runnerConfig: {},
    logDir,
    pollIntervalMs: 60_000,
    now: () => "2026-07-03T01:17:00.000Z",
    runLmstatFn: async () => ({
      ok: false,
      stdout: "lmstat - Copyright (c) Flexera\n",
      stderr: "Invalid license file syntax",
      error: "",
      exitCode: 1,
    }),
  });

  const snapshot = await monitor.collect();

  assert.equal(snapshot.ok, false);
  assert.match(snapshot.errors.join(" "), /Invalid license file syntax/);
  assert.match(snapshot.errors.join(" "), /lmstat - Copyright/);
});
