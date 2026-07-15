import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { normalizeAppConfig } from "../src/config.js";

test("normalizeAppConfig loads .env defaults from cwd", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "comsol-config-"));
  await writeFile(
    path.join(cwd, ".env"),
    [
      "COMSOL_LICENSE=1718@licenses",
      'LMUTIL_PATH="C:\\Program Files\\COMSOL\\Multiphysics\\license\\win64\\lmutil.exe"',
      "POLL_INTERVAL_SECONDS=10",
      "",
    ].join("\n"),
    "utf8",
  );

  const config = normalizeAppConfig({}, cwd);

  assert.equal(config.runner.license, "1718@licenses");
  assert.equal(config.runner.lmutilPath, "C:\\Program Files\\COMSOL\\Multiphysics\\license\\win64\\lmutil.exe");
  assert.equal(config.pollIntervalMs, 10_000);
});

test("normalizeAppConfig keeps explicit environment values over .env defaults", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "comsol-config-"));
  await writeFile(path.join(cwd, ".env"), "HOST=0.0.0.0\nPORT=9999\n", "utf8");

  const config = normalizeAppConfig({ HOST: "127.0.0.1", PORT: "3100" }, cwd);

  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.port, 3100);
});