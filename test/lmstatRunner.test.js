import assert from "node:assert/strict";
import { test } from "node:test";

import { buildLmstatInvocation, normalizeRunnerConfig } from "../src/lmstatRunner.js";

test("buildLmstatInvocation includes an explicit license target when configured", () => {
  const invocation = buildLmstatInvocation({
    lmutilPath: "C:\\COMSOL\\Multiphysics\\license\\win64\\lmutil.exe",
    license: "27000@licsrv",
  });

  assert.equal(invocation.file, "C:\\COMSOL\\Multiphysics\\license\\win64\\lmutil.exe");
  assert.deepEqual(invocation.args, ["lmstat", "-a", "-c", "27000@licsrv"]);
});

test("buildLmstatInvocation lets lmutil use LM_LICENSE_FILE when license is omitted", () => {
  const invocation = buildLmstatInvocation({
    lmutilPath: "lmutil",
    license: "",
  });

  assert.equal(invocation.file, "lmutil");
  assert.deepEqual(invocation.args, ["lmstat", "-a"]);
});

test("buildLmstatInvocation supports direct lmstat executable paths", () => {
  const invocation = buildLmstatInvocation({
    lmutilPath: "C:\\FlexNet\\lmstat.exe",
    license: "27000@licsrv",
  });

  assert.equal(invocation.file, "C:\\FlexNet\\lmstat.exe");
  assert.deepEqual(invocation.args, ["-a", "-c", "27000@licsrv"]);
});

test("normalizeRunnerConfig applies safe defaults and integer timeout", () => {
  const config = normalizeRunnerConfig({
    LMUTIL_PATH: "",
    COMSOL_LICENSE: "1718@licenses",
    LMSTAT_TIMEOUT_MS: "3000",
  });

  assert.deepEqual(config, {
    lmutilPath: "lmutil",
    license: "1718@licenses",
    timeoutMs: 3000,
  });
});
