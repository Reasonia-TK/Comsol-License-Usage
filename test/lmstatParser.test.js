import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { parseLmstatOutput } from "../src/lmstatParser.js";

test("parseLmstatOutput extracts feature totals and checked-out users", async () => {
  const output = await readFile(new URL("./fixtures/lmstat-sample.txt", import.meta.url), "utf8");

  const snapshot = parseLmstatOutput(output, {
    capturedAt: "2026-07-03T01:15:00.000Z",
  });

  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.capturedAt, "2026-07-03T01:15:00.000Z");
  assert.equal(snapshot.totals.featureCount, 3);
  assert.equal(snapshot.totals.issued, 7);
  assert.equal(snapshot.totals.inUse, 3);

  const comsol = snapshot.features.find((feature) => feature.name === "COMSOL");
  assert.equal(comsol.total, 4);
  assert.equal(comsol.used, 2);
  assert.equal(comsol.users.length, 2);
  assert.deepEqual(comsol.users[0], {
    user: "alice",
    host: "workstation1",
    display: "/dev/pts/0",
    version: "v6.200",
    serverHandle: "licsrv/27000 101",
    start: "Fri 7/3 9:12",
    raw: "alice workstation1 /dev/pts/0 (v6.200) (licsrv/27000 101), start Fri 7/3 9:12",
  });

  const cadImport = snapshot.features.find((feature) => feature.name === "CADIMPORT");
  assert.equal(cadImport.total, 1);
  assert.equal(cadImport.used, 0);
  assert.deepEqual(cadImport.users, []);
});

test("parseLmstatOutput can filter features by regular expression", async () => {
  const output = await readFile(new URL("./fixtures/lmstat-sample.txt", import.meta.url), "utf8");

  const snapshot = parseLmstatOutput(output, {
    featurePattern: /^(COMSOL|CFD)$/,
  });

  assert.deepEqual(
    snapshot.features.map((feature) => feature.name),
    ["COMSOL", "CFD"],
  );
  assert.equal(snapshot.totals.featureCount, 2);
  assert.equal(snapshot.totals.inUse, 3);
});

test("parseLmstatOutput records an error when no feature blocks are found", () => {
  const snapshot = parseLmstatOutput("lmutil failed: cannot connect to license server");

  assert.equal(snapshot.ok, false);
  assert.equal(snapshot.features.length, 0);
  assert.match(snapshot.errors[0], /No FlexNet feature usage blocks/);
  assert.match(snapshot.errors[0], /cannot connect to license server/);
});
