import assert from "node:assert/strict";
import { test } from "node:test";

test("module selection filters the current license table", async () => {
  const elements = createFakeDom();
  const snapshot = {
    ok: true,
    capturedAt: "2026-07-03T01:15:00.000Z",
    totals: { featureCount: 3, issued: 8, inUse: 3 },
    features: [
      { name: "COMSOL", total: 4, used: 2, users: [] },
      { name: "CADIMPORT", total: 1, used: 0, users: [] },
      { name: "CFD", total: 3, used: 1, users: [] },
    ],
    errors: [],
  };

  globalThis.document = {
    documentElement: {
      setAttribute() {},
    },
    querySelector(selector) {
      const element = elements.get(selector);
      assert.ok(element, `missing fake element for ${selector}`);
      return element;
    },
  };
  globalThis.window = {
    devicePixelRatio: 1,
    setInterval: () => 1,
    clearInterval: () => {},
    matchMedia: () => ({ matches: false }),
    localStorage: {
      getItem: () => null,
      setItem: () => {},
    },
  };
  globalThis.fetch = async (url) => {
    if (url === "/api/status") {
      return jsonResponse({
        running: true,
        servers: [{ id: "default", name: "27000@licsrv", license: "27000@licsrv", ok: true, current: snapshot }],
        config: {
          host: "127.0.0.1",
          port: 3100,
          logDir: "data/logs",
          license: "27000@licsrv",
          servers: [{ id: "default", name: "27000@licsrv", license: "27000@licsrv", featureFilter: "" }],
        },
      });
    }

    if (url === "/api/history?limit=48") {
      return jsonResponse([]);
    }

    throw new Error(`unexpected fetch: ${url}`);
  };

  await import(`../public/app.js?module-filter=${Date.now()}`);

  const rows = elements.get("#featureRows");
  assert.match(rows.innerHTML, /COMSOL/);
  assert.match(rows.innerHTML, /CADIMPORT/);

  const moduleSelect = elements.get("#moduleSelect");
  moduleSelect.selectValues(["COMSOL"]);
  moduleSelect.dispatch("change");

  assert.match(rows.innerHTML, /COMSOL/);
  assert.doesNotMatch(rows.innerHTML, /CADIMPORT/);
  assert.doesNotMatch(rows.innerHTML, /CFD/);
});

function jsonResponse(body) {
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => body,
  };
}

function createFakeDom() {
  const ids = [
    "themeToggle",
    "refreshButton",
    "collectButton",
    "autoRefresh",
    "liveDot",
    "updatedAt",
    "serverInfo",
    "kpiCards",
    "tableMeta",
    "tableHeadRow",
    "featureRows",
    "logDir",
    "message",
    "chartSvg",
    "chartMeta",
    "chartTicks",
    "chartLegend",
    "alertsBody",
    "alertCount",
    "tabCurrent",
    "tabHistory",
    "viewCurrent",
    "viewHistory",
    "settingsButton",
    "settingsModal",
    "settingsClose",
    "settingsCancel",
    "settingsSave",
    "settingsMessage",
    "serverList",
    "serverAdd",
    "setLmutilPath",
    "setPollInterval",
    "setLogDir",
    "setIncludeRaw",
    "setAutoStart",
    "autoStartRow",
    "browseLmutil",
    "browseLogDir",
    "histFrom",
    "histTo",
    "histPresets",
    "histApply",
    "histExport",
    "histChartSvg",
    "histChartMeta",
    "histChartTicks",
    "histChartLegend",
    "histAggRows",
    "histAggMeta",
    "histUserRows",
    "histUserMeta",
    "histMessage",
  ];
  const elements = new Map(ids.map((id) => [`#${id}`, new FakeElement(id)]));
  elements.set("#moduleSelect", new FakeSelectElement("moduleSelect"));
  elements.set("#histModuleSelect", new FakeSelectElement("histModuleSelect"));
  elements.set("#histUnit", new FakeSelectElement("histUnit"));
  elements.set("#serverSelect", new FakeSelectElement("serverSelect"));
  elements.get("#autoRefresh").checked = true;
  return elements;
}

class FakeElement {
  constructor(id) {
    this.id = id;
    this.textContent = "";
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.listeners = new Map();
    this._innerHTML = "";
    this.classList = {
      toggle: () => {},
      add: () => {},
      remove: () => {},
      contains: () => false,
    };
  }

  addEventListener(type, listener) {
    this.listeners.set(type, listener);
  }

  dispatch(type) {
    this.listeners.get(type)?.({ target: this });
  }

  setAttribute() {}

  set innerHTML(value) {
    this._innerHTML = String(value);
  }

  get innerHTML() {
    return this._innerHTML;
  }
}

class FakeSelectElement extends FakeElement {
  constructor(id) {
    super(id);
    this.options = [];
  }

  set innerHTML(value) {
    this._innerHTML = String(value);
    this.options = [...this._innerHTML.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map((match) => ({
      value: unescapeHtml(match[1]),
      textContent: unescapeHtml(match[2]),
      selected: false,
    }));
  }

  get innerHTML() {
    return this._innerHTML;
  }

  get selectedOptions() {
    return this.options.filter((option) => option.selected);
  }

  selectValues(values) {
    const selected = new Set(values);
    for (const option of this.options) {
      option.selected = selected.has(option.value);
    }
  }
}

function unescapeHtml(value) {
  return value
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}
