#!/usr/bin/env node
import { readFile } from "node:fs/promises";

import { normalizeAppConfig, publicConfig } from "./config.js";
import { parseLmstatOutput } from "./lmstatParser.js";
import { MonitorPool } from "./monitorPool.js";
import { startHttpServer } from "./server.js";

const command = process.argv[2] ?? "serve";

try {
  if (command === "serve") {
    await serve();
  } else if (command === "collect") {
    await collectOnce();
  } else if (command === "parse") {
    await parseFile(process.argv[3]);
  } else {
    printHelp();
    process.exitCode = command === "help" || command === "--help" || command === "-h" ? 0 : 1;
  }
} catch (error) {
  console.error(error?.stack ?? error?.message ?? String(error));
  process.exitCode = 1;
}

async function serve() {
  const config = normalizeAppConfig();
  const pool = new MonitorPool({
    servers: config.servers,
    logDir: config.logDir,
    pollIntervalMs: config.pollIntervalMs,
    includeRaw: config.includeRaw,
  });

  pool.start();
  const server = await startHttpServer({ config, pool });
  const url = `http://${config.host}:${config.port}/`;
  console.log(`COMSOL license usage monitor: ${url}`);
  console.log(`Logs: ${config.logDir}`);
  console.log(`Configuration: ${JSON.stringify(publicConfig(config))}`);

  process.on("SIGINT", () => {
    pool.stop();
    server.close(() => process.exit(0));
  });
}

async function collectOnce() {
  const config = normalizeAppConfig();
  const pool = new MonitorPool({
    servers: config.servers,
    logDir: config.logDir,
    pollIntervalMs: config.pollIntervalMs,
    includeRaw: config.includeRaw,
  });
  const snapshots = await pool.collect();
  console.log(JSON.stringify(snapshots, null, 2));
  process.exitCode = snapshots.every((snapshot) => snapshot.ok) ? 0 : 2;
}

async function parseFile(filePath) {
  if (!filePath) {
    throw new Error("parse requires an lmstat output file path.");
  }
  const output = await readFile(filePath, "utf8");
  console.log(JSON.stringify(parseLmstatOutput(output), null, 2));
}

function printHelp() {
  console.log(`Usage:
  node src/cli.js serve       Start web UI and periodic logging
  node src/cli.js collect     Collect one sample and append logs
  node src/cli.js parse FILE  Parse saved lmstat output

Environment:
  COMSOL_LICENSE=27000@license-server
  LMUTIL_PATH=lmutil
  POLL_INTERVAL_SECONDS=60
  LOG_DIR=data/logs
  FEATURE_FILTER=^(COMSOL|CADIMPORT|CFD)$
  PORT=3100
  HOST=127.0.0.1`);
}
