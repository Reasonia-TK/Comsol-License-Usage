import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { normalizeAppConfig } from "../src/config.js";
import {
  SettingsValidationError,
  defaultSettingsPath,
  loadSettings,
  resolveServers,
  saveSettings,
  settingsToEnvOverrides,
  validateSettings,
} from "../src/settingsStore.js";

async function makeTempDir() {
  return mkdtemp(path.join(tmpdir(), "comsol-settings-"));
}

test("loadSettings returns empty object when the file does not exist", async () => {
  const dir = await makeTempDir();
  assert.deepEqual(loadSettings(path.join(dir, "config.json")), {});
});

test("loadSettings rejects invalid JSON with a meaningful message", async () => {
  const dir = await makeTempDir();
  const settingsPath = path.join(dir, "config.json");
  await writeFile(settingsPath, "{broken", "utf8");

  assert.throws(() => loadSettings(settingsPath), /不正な JSON/);
});

test("loadSettings migrates legacy single-server settings and ignores unknown keys", async () => {
  const dir = await makeTempDir();
  const settingsPath = path.join(dir, "config.json");
  await writeFile(settingsPath, JSON.stringify({ license: "27000@licsrv", featureFilter: "^COMSOL", evil: "x" }), "utf8");

  assert.deepEqual(loadSettings(settingsPath), {
    servers: [{ id: "default", name: "27000@licsrv", license: "27000@licsrv", featureFilter: "^COMSOL" }],
  });
});

test("saveSettings merges into existing settings and persists JSON", async () => {
  const dir = await makeTempDir();
  const settingsPath = path.join(dir, "config.json");

  saveSettings(settingsPath, {
    servers: [{ id: "srv-a", name: "本社", license: "27000@licsrv" }],
    pollIntervalSeconds: 30,
  });
  const saved = saveSettings(settingsPath, { pollIntervalSeconds: 120 });

  assert.equal(saved.servers[0].license, "27000@licsrv");
  assert.equal(saved.pollIntervalSeconds, 120);

  const onDisk = JSON.parse(await readFile(settingsPath, "utf8"));
  assert.equal(onDisk.pollIntervalSeconds, 120);
  assert.equal(onDisk.servers.length, 1);
});

test("saveSettings rejects invalid values without writing", async () => {
  const dir = await makeTempDir();
  const settingsPath = path.join(dir, "config.json");

  assert.throws(() => saveSettings(settingsPath, { pollIntervalSeconds: 0 }), SettingsValidationError);
  assert.deepEqual(loadSettings(settingsPath), {});
});

test("validateSettings reports each invalid field", () => {
  const { errors } = validateSettings({
    pollIntervalSeconds: "abc",
    port: 99999,
    host: " ",
    logDir: "",
    servers: [{ name: "空ライセンス" }, { license: "27000@ok", featureFilter: "([" }],
  });

  assert.equal(errors.length, 6);
});

test("validateSettings normalizes valid values", () => {
  const { errors, normalized } = validateSettings({
    servers: [{ license: " 27000@licsrv " }],
    pollIntervalSeconds: "45",
    includeRaw: "true",
    port: "3200",
  });

  assert.deepEqual(errors, []);
  assert.equal(normalized.servers[0].license, "27000@licsrv");
  assert.equal(normalized.servers[0].name, "27000@licsrv");
  assert.match(normalized.servers[0].id, /^srv-[0-9a-f]{8}$/);
  assert.equal(normalized.pollIntervalSeconds, 45);
  assert.equal(normalized.includeRaw, true);
  assert.equal(normalized.port, 3200);
});

test("validateSettings keeps valid ids and rejects duplicates", () => {
  const ok = validateSettings({
    servers: [
      { id: "srv-a", name: "A", license: "27000@a" },
      { id: "srv-b", name: "B", license: "27001@b" },
    ],
  });
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(
    ok.normalized.servers.map((server) => server.id),
    ["srv-a", "srv-b"],
  );

  const dup = validateSettings({
    servers: [
      { id: "srv-a", license: "27000@a" },
      { id: "srv-a", license: "27001@b" },
    ],
  });
  assert.equal(dup.errors.length, 1);
  assert.match(dup.errors[0], /重複/);
});

test("settingsToEnvOverrides maps shared settings keys to env keys", () => {
  const overrides = settingsToEnvOverrides({
    lmutilPath: "C:\\lmutil.exe",
    pollIntervalSeconds: 30,
    includeRaw: false,
    port: 3200,
    host: "0.0.0.0",
  });

  assert.deepEqual(overrides, {
    LMUTIL_PATH: "C:\\lmutil.exe",
    POLL_INTERVAL_SECONDS: "30",
    PORT: "3200",
    HOST: "0.0.0.0",
    LOG_RAW: "0",
  });
});

test("resolveServers falls back to environment for single-server configs", () => {
  const fromEnv = resolveServers({}, { COMSOL_LICENSE: "27000@envsrv", FEATURE_FILTER: "^CFD" });
  assert.deepEqual(fromEnv, [{ id: "default", name: "27000@envsrv", license: "27000@envsrv", featureFilter: "^CFD" }]);

  const noLicense = resolveServers({}, {});
  assert.equal(noLicense.length, 1);
  assert.equal(noLicense[0].id, "default");
  assert.equal(noLicense[0].license, "");

  const fromSettings = resolveServers(
    { servers: [{ id: "srv-a", name: "本社", license: "27000@a", featureFilter: "" }] },
    { COMSOL_LICENSE: "27000@ignored" },
  );
  assert.equal(fromSettings.length, 1);
  assert.equal(fromSettings[0].license, "27000@a");
});

test("normalizeAppConfig prefers settings file over environment and .env", async () => {
  const cwd = await makeTempDir();
  await writeFile(path.join(cwd, ".env"), "COMSOL_LICENSE=1111@dotenv\nPORT=1111\n", "utf8");
  const settingsPath = path.join(cwd, "data", "config.json");
  saveSettings(settingsPath, { license: "27000@settings", pollIntervalSeconds: 15 });

  const config = normalizeAppConfig({ COMSOL_LICENSE: "2222@env" }, cwd, { settingsPath });

  assert.equal(config.runner.license, "27000@settings");
  assert.equal(config.pollIntervalMs, 15_000);
  assert.equal(config.port, 1111);
  assert.equal(config.settingsPath, settingsPath);
});

test("defaultSettingsPath honors SETTINGS_PATH", () => {
  const resolved = defaultSettingsPath({ SETTINGS_PATH: "custom/app.json" }, "C:\\base");
  assert.equal(resolved, path.resolve("C:\\base", "custom/app.json"));

  const fallback = defaultSettingsPath({}, "C:\\base");
  assert.equal(fallback, path.resolve("C:\\base", "data", "config.json"));
});
