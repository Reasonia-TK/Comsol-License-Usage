import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { appendSnapshotLog, readRecentSnapshots } from "../src/logger.js";

test("appendSnapshotLog writes JSONL snapshots and feature CSV rows", async () => {
  const logDir = await mkdtemp(path.join(tmpdir(), "comsol-license-usage-"));
  const snapshot = {
    ok: true,
    capturedAt: "2026-07-03T01:15:00.000Z",
    totals: { featureCount: 1, issued: 4, inUse: 2 },
    features: [
      {
        name: "COMSOL",
        total: 4,
        used: 2,
        users: [
          {
            user: "alice",
            host: "workstation1",
            display: "/dev/pts/0",
            version: "v6.200",
            serverHandle: "licsrv/27000 101",
            start: "Fri 7/3 9:12",
            raw: "alice workstation1 /dev/pts/0 (v6.200) (licsrv/27000 101), start Fri 7/3 9:12",
          },
        ],
      },
    ],
    errors: [],
  };

  const written = await appendSnapshotLog({ logDir, snapshot });
  const jsonl = await readFile(written.snapshotPath, "utf8");
  const csv = await readFile(written.csvPath, "utf8");
  const history = await readRecentSnapshots({ logDir, limit: 1 });

  assert.match(jsonl, /"name":"COMSOL"/);
  assert.match(csv, /^captured_at,ok,feature,total,used,user_count,users,messages/m);
  assert.match(csv, /2026-07-03T01:15:00.000Z,true,COMSOL,4,2,1,alice@workstation1,/);
  assert.equal(history.length, 1);
  assert.equal(history[0].features[0].name, "COMSOL");
});
