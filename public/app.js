const REFRESH_INTERVAL_MS = 15_000;
const CLIENT_HISTORY_LIMIT = 288;

const STATUS_META = {
  crit: { label: "逼迫", color: "var(--crit)", pill: "rgba(195,69,50,.12)" },
  warn: { label: "高負荷", color: "var(--warn)", pill: "rgba(192,138,44,.14)" },
  ok: { label: "通常", color: "var(--ok)", pill: "rgba(75,157,110,.13)" },
  idle: { label: "未使用", color: "var(--idle)", pill: "rgba(150,160,170,.14)" },
};

const CHART_COLORS = ["var(--accent)", "#7a5ea8", "#b5622f", "#2f8fa8", "#a34b8c", "#4f8f4f"];

const state = {
  timer: null,
  busy: false,
  history: [],
  clientHistory: [],
  currentFeatures: [],
  selectedFeatures: [],
  sortKey: "util",
  sortDir: -1,
  theme: loadInitialTheme(),
  view: "current",
  histSnapshots: [],
  histSelectedFeatures: [],
  servers: [],
  selectedServer: loadSelectedServer(),
  editServers: [],
};

const elements = {
  themeToggle: document.querySelector("#themeToggle"),
  refreshButton: document.querySelector("#refreshButton"),
  collectButton: document.querySelector("#collectButton"),
  autoRefresh: document.querySelector("#autoRefresh"),
  liveDot: document.querySelector("#liveDot"),
  updatedAt: document.querySelector("#updatedAt"),
  serverInfo: document.querySelector("#serverInfo"),
  kpiCards: document.querySelector("#kpiCards"),
  moduleSelect: document.querySelector("#moduleSelect"),
  tableMeta: document.querySelector("#tableMeta"),
  tableHeadRow: document.querySelector("#tableHeadRow"),
  featureRows: document.querySelector("#featureRows"),
  logDir: document.querySelector("#logDir"),
  message: document.querySelector("#message"),
  chartSvg: document.querySelector("#chartSvg"),
  chartMeta: document.querySelector("#chartMeta"),
  chartTicks: document.querySelector("#chartTicks"),
  chartLegend: document.querySelector("#chartLegend"),
  alertsBody: document.querySelector("#alertsBody"),
  alertCount: document.querySelector("#alertCount"),
  tabCurrent: document.querySelector("#tabCurrent"),
  tabHistory: document.querySelector("#tabHistory"),
  viewCurrent: document.querySelector("#viewCurrent"),
  viewHistory: document.querySelector("#viewHistory"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsModal: document.querySelector("#settingsModal"),
  settingsClose: document.querySelector("#settingsClose"),
  settingsCancel: document.querySelector("#settingsCancel"),
  settingsSave: document.querySelector("#settingsSave"),
  settingsMessage: document.querySelector("#settingsMessage"),
  serverSelect: document.querySelector("#serverSelect"),
  serverList: document.querySelector("#serverList"),
  serverAdd: document.querySelector("#serverAdd"),
  setLmutilPath: document.querySelector("#setLmutilPath"),
  setPollInterval: document.querySelector("#setPollInterval"),
  setLogDir: document.querySelector("#setLogDir"),
  setIncludeRaw: document.querySelector("#setIncludeRaw"),
  setAutoStart: document.querySelector("#setAutoStart"),
  autoStartRow: document.querySelector("#autoStartRow"),
  browseLmutil: document.querySelector("#browseLmutil"),
  browseLogDir: document.querySelector("#browseLogDir"),
  histFrom: document.querySelector("#histFrom"),
  histTo: document.querySelector("#histTo"),
  histPresets: document.querySelector("#histPresets"),
  histApply: document.querySelector("#histApply"),
  histUnit: document.querySelector("#histUnit"),
  histExport: document.querySelector("#histExport"),
  histModuleSelect: document.querySelector("#histModuleSelect"),
  histChartSvg: document.querySelector("#histChartSvg"),
  histChartMeta: document.querySelector("#histChartMeta"),
  histChartTicks: document.querySelector("#histChartTicks"),
  histChartLegend: document.querySelector("#histChartLegend"),
  histAggRows: document.querySelector("#histAggRows"),
  histAggMeta: document.querySelector("#histAggMeta"),
  histUserRows: document.querySelector("#histUserRows"),
  histUserMeta: document.querySelector("#histUserMeta"),
  histMessage: document.querySelector("#histMessage"),
};

applyTheme(state.theme);
renderTableHead();

elements.themeToggle.addEventListener("click", () => {
  applyTheme(state.theme === "dark" ? "light" : "dark");
});
elements.refreshButton.addEventListener("click", () => refresh());
elements.collectButton.addEventListener("click", () => collectNow());
elements.autoRefresh.addEventListener("change", () => {
  if (elements.autoRefresh.checked) {
    state.timer = window.setInterval(refresh, REFRESH_INTERVAL_MS);
  } else if (state.timer) {
    window.clearInterval(state.timer);
    state.timer = null;
  }
  updateLiveDot();
});
elements.moduleSelect.addEventListener("change", () => {
  state.selectedFeatures = selectedValues(elements.moduleSelect);
  renderTable();
  renderChart();
});
elements.tableHeadRow.addEventListener("click", (event) => {
  const target = event.target?.closest?.("[data-sort]");
  if (!target) {
    return;
  }
  setSort(target.dataset.sort);
});

elements.tabCurrent.addEventListener("click", () => switchView("current"));
elements.tabHistory.addEventListener("click", () => switchView("history"));

elements.serverSelect.addEventListener("change", () => {
  state.selectedServer = elements.serverSelect.value || "all";
  try {
    window.localStorage?.setItem("selectedServer", state.selectedServer);
  } catch {
    // 永続化できなくても表示は切り替える
  }
  renderScope();
  if (state.view === "history") {
    void loadHistoryView();
  }
});

elements.serverAdd.addEventListener("click", () => {
  state.editServers.push({ id: "", name: "", license: "", featureFilter: "" });
  renderServerList();
});
elements.serverList.addEventListener("input", (event) => {
  const field = event.target?.dataset?.field;
  const index = Number.parseInt(event.target?.dataset?.index ?? "", 10);
  if (field && Number.isInteger(index) && state.editServers[index]) {
    state.editServers[index][field] = event.target.value;
  }
});
elements.serverList.addEventListener("click", (event) => {
  const target = event.target?.closest?.("[data-remove]");
  if (!target) {
    return;
  }
  state.editServers.splice(Number.parseInt(target.dataset.remove, 10), 1);
  renderServerList();
});

elements.settingsButton.addEventListener("click", () => openSettings());
elements.settingsClose.addEventListener("click", () => closeSettings());
elements.settingsCancel.addEventListener("click", () => closeSettings());
elements.settingsSave.addEventListener("click", () => saveSettings());
elements.browseLmutil.addEventListener("click", async () => {
  const picked = await window.native?.pickFile?.();
  if (picked) {
    elements.setLmutilPath.value = picked;
  }
});
elements.browseLogDir.addEventListener("click", async () => {
  const picked = await window.native?.pickFolder?.();
  if (picked) {
    elements.setLogDir.value = picked;
  }
});

elements.histApply.addEventListener("click", () => loadHistoryView());
elements.histUnit.addEventListener("change", () => renderHistoryAggregate());
elements.histExport.addEventListener("click", () => exportHistoryCsv());
elements.histPresets.addEventListener("click", (event) => {
  const target = event.target?.closest?.("[data-days]");
  if (!target) {
    return;
  }
  applyHistoryPreset(Number.parseInt(target.dataset.days, 10));
});
elements.histModuleSelect.addEventListener("change", () => {
  state.histSelectedFeatures = selectedValues(elements.histModuleSelect);
  renderHistoryChart();
});

initHistoryDates();
state.timer = window.setInterval(refresh, REFRESH_INTERVAL_MS);
await refresh();

async function refresh() {
  if (state.busy) {
    return;
  }
  state.busy = true;
  try {
    const [status, history] = await Promise.all([
      fetchJson("/api/status"),
      fetchJson(`/api/history?limit=${48 * Math.max(1, state.servers.length || 1)}`),
    ]);
    state.servers = status.servers ?? [];
    state.config = status.config ?? {};
    state.running = Boolean(status.running);
    state.history = history;
    for (const { current } of state.servers) {
      recordClientHistory(current);
    }
    syncServerOptions();
    renderScope();
  } catch (error) {
    showMessage(error.message);
  } finally {
    state.busy = false;
  }
}

async function collectNow() {
  elements.collectButton.disabled = true;
  try {
    const target = state.selectedServer === "all" ? "all" : state.selectedServer;
    await fetchJson(`/api/collect?server=${encodeURIComponent(target)}`, { method: "POST" });
    await refresh();
  } catch (error) {
    showMessage(error.message);
  } finally {
    elements.collectButton.disabled = false;
  }
}

/* ---- server scope ---- */

function loadSelectedServer() {
  try {
    return window.localStorage?.getItem("selectedServer") || "all";
  } catch {
    return "all";
  }
}

function syncServerOptions() {
  const options = [{ value: "all", label: "すべてのサーバー" }].concat(
    state.servers.map((server) => ({ value: server.id, label: server.name })),
  );
  const html = options
    .map((option) => `<option value="${escapeHtml(option.value)}">${escapeHtml(option.label)}</option>`)
    .join("");
  if (elements.serverSelect.innerHTML !== html) {
    elements.serverSelect.innerHTML = html;
  }
  if (state.selectedServer !== "all" && !state.servers.some((server) => server.id === state.selectedServer)) {
    state.selectedServer = "all";
  }
  elements.serverSelect.value = state.selectedServer;
}

function selectedCurrents() {
  if (state.selectedServer === "all") {
    return state.servers;
  }
  return state.servers.filter((server) => server.id === state.selectedServer);
}

function isAllScope() {
  return state.selectedServer === "all" && state.servers.length > 1;
}

function defaultServerId() {
  return state.servers[0]?.id ?? "default";
}

/** 選択スコープの Feature 一覧(サーバー情報付き) */
function scopedFeatures() {
  const entries = [];
  for (const server of selectedCurrents()) {
    for (const feature of server.current?.features ?? []) {
      entries.push({ ...feature, serverId: server.id, serverName: server.name });
    }
  }
  return entries;
}

/** 選択スコープのスナップショット履歴(サーバーごとにグループ化) */
function scopedHistoryByServer() {
  const groups = new Map();
  const fallback = defaultServerId();
  for (const snapshot of effectiveHistory()) {
    const serverId = snapshot.serverId ?? fallback;
    if (state.selectedServer !== "all" && serverId !== state.selectedServer) {
      continue;
    }
    let list = groups.get(serverId);
    if (!list) {
      list = [];
      groups.set(serverId, list);
    }
    list.push(snapshot);
  }
  return groups;
}

function renderScope() {
  const currents = selectedCurrents();
  const snapshots = currents.map((server) => server.current).filter(Boolean);

  elements.logDir.textContent = state.config?.logDir ?? "-";
  elements.serverInfo.textContent = buildServerInfo(currents);
  updateLiveDot();

  const latest = snapshots.map((snapshot) => snapshot.capturedAt).sort().at(-1);
  elements.updatedAt.textContent = latest ? formatDateTime(latest) : "-";

  const errors = snapshots.flatMap((snapshot) => snapshot.errors ?? []);
  if (errors.length) {
    showMessage([...new Set(errors)].join(" / "));
  } else {
    hideMessage();
  }

  state.currentFeatures = scopedFeatures();
  syncModuleOptions(state.history, state.currentFeatures);
  renderKpis(snapshots, countActiveUsers(state.currentFeatures));
  renderTable();
  renderChart();
}

function buildServerInfo(currents) {
  if (state.selectedServer === "all") {
    const up = currents.filter((server) => server.current?.ok).length;
    return state.servers.length ? `${state.servers.length} サーバー · ${up} UP / ${currents.length - up} DOWN` : "サーバー未登録";
  }
  const server = currents[0];
  if (!server) {
    return "-";
  }
  const upDown = server.current ? (server.current.ok ? "UP" : "DOWN") : state.running ? "取得中" : "停止";
  return [server.name, server.license, upDown].filter(Boolean).join(" · ");
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }
  return await response.json();
}

function updateLiveDot() {
  const running = elements.autoRefresh.checked;
  const currents = selectedCurrents();
  const snapshots = currents.map((server) => server.current).filter(Boolean);
  const ok = snapshots.length === 0 || snapshots.every((snapshot) => snapshot.ok);
  elements.liveDot.classList.toggle("is-live", running && ok);
  elements.liveDot.classList.toggle("is-down", running && !ok);
}

function toRow(feature) {
  const total = feature.total ?? 0;
  const used = feature.used ?? 0;
  const util = total > 0 ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const status = total === 0 || used === 0 ? "idle" : util >= 90 ? "crit" : util >= 75 ? "warn" : "ok";
  const meta = STATUS_META[status];
  const users = (feature.users ?? []).map((user) => ({
    who: `${user.user}@${user.host}`,
    initial: (user.user?.[0] ?? "?").toUpperCase(),
  }));
  return {
    name: feature.name,
    serverId: feature.serverId,
    serverName: feature.serverName,
    used,
    total,
    util,
    status,
    statusLabel: meta.label,
    color: meta.color,
    pillBg: meta.pill,
    users,
    topUsers: users.slice(0, 3),
    userCountStr: `${used} 名`,
  };
}

function renderKpis(snapshots, activeUsers) {
  const inUse = snapshots.reduce((sum, snapshot) => sum + (snapshot.totals?.inUse ?? 0), 0);
  const issued = snapshots.reduce((sum, snapshot) => sum + (snapshot.totals?.issued ?? 0), 0);
  const utilPct = issued > 0 ? Math.round((inUse / issued) * 100) : 0;
  const rows = state.currentFeatures.map(toRow);
  const critCount = rows.filter((row) => row.status === "crit").length;
  const warnCount = rows.filter((row) => row.status === "warn").length;

  const cards = [
    { label: "使用中", value: inUse, sub: `/ ${issued}`, color: "var(--text)" },
    { label: "全体使用率", value: `${utilPct}%`, sub: "", color: utilPct >= 75 ? "var(--warn)" : "var(--text)" },
    { label: "逼迫モジュール", value: critCount, sub: "≥90%", color: critCount ? "var(--crit)" : "var(--text)" },
    { label: "高負荷", value: warnCount, sub: "≥75%", color: warnCount ? "var(--warn)" : "var(--text)" },
    { label: "アクティブ利用者", value: activeUsers, sub: "名", color: "var(--text)" },
  ];

  elements.kpiCards.innerHTML = cards
    .map(
      (card) => `<article class="kpi">
        <div class="kpi-label">${escapeHtml(card.label)}</div>
        <div class="kpi-value-row">
          <span class="kpi-value" style="color:${card.color}">${escapeHtml(String(card.value))}</span>
          <span class="kpi-sub">${escapeHtml(card.sub)}</span>
        </div>
      </article>`,
    )
    .join("");
}

function renderTableHead() {
  const arrow = (key) => (state.sortKey === key ? (state.sortDir < 0 ? "↓" : "↑") : "");
  elements.tableHeadRow.innerHTML = `
    <th class="sortable" data-sort="name">Feature ${arrow("name")}</th>
    <th class="sortable" data-sort="util">使用率 ${arrow("util")}</th>
    <th class="sortable num" data-sort="used">使用/発行 ${arrow("used")}</th>
    <th>利用者</th>
    <th class="num">24h トレンド</th>
  `;
}

function setSort(key) {
  state.sortDir = state.sortKey === key ? -state.sortDir : key === "name" ? 1 : -1;
  state.sortKey = key;
  renderTableHead();
  renderTable();
}

function sortRows(rows) {
  return [...rows].sort((a, b) =>
    state.sortKey === "name" ? a.name.localeCompare(b.name, "ja") * state.sortDir : (a[state.sortKey] - b[state.sortKey]) * state.sortDir,
  );
}

function renderTable() {
  const features = filterFeaturesForDisplay(state.currentFeatures, state.selectedFeatures);
  elements.tableMeta.textContent = `${state.currentFeatures.length} modules`;

  if (!features.length) {
    const message = state.selectedFeatures.length
      ? "選択中のFeatureに現在データがありません。"
      : "表示できるFeatureがありません。";
    elements.featureRows.innerHTML = `<tr class="empty-row"><td colspan="5">${escapeHtml(message)}</td></tr>`;
    renderAlerts([]);
    return;
  }

  const rows = sortRows(features.map(toRow));
  const showServerBadge = isAllScope();

  elements.featureRows.innerHTML = rows
    .map((row) => {
      const spark = buildSpark(featureHistorySeries(row.name, row.serverId), 78, 26);
      const usersHtml = row.topUsers.length
        ? row.topUsers.map((user) => `<span class="avatar" title="${escapeHtml(user.who)}">${escapeHtml(user.initial)}</span>`).join("")
        : "";
      const badge = showServerBadge && row.serverName ? `<span class="server-badge">${escapeHtml(row.serverName)}</span>` : "";
      return `<tr class="rowh">
        <td>
          <div class="feature-name">
            <span class="status-dot" style="background:${row.color}"></span>
            <span class="label">${escapeHtml(row.name)}</span>${badge}
          </div>
        </td>
        <td>
          <div class="util-cell">
            <span class="util-track"><span class="util-fill" style="width:${row.util}%;background:${row.color}"></span></span>
            <span class="util-pct">${row.util}%</span>
          </div>
        </td>
        <td class="num">${row.used}<span style="color:var(--faint)">/${row.total}</span></td>
        <td>
          <div class="users-cell">
            <span class="avatar-stack">${usersHtml}</span>
            <span class="user-count">${escapeHtml(row.userCountStr)}</span>
          </div>
        </td>
        <td>
          <svg class="spark" viewBox="0 0 78 26" preserveAspectRatio="none">
            <polyline points="${spark}" fill="none" stroke="${row.color}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round"></polyline>
          </svg>
        </td>
      </tr>`;
    })
    .join("");

  renderAlerts(rows);
}

function renderAlerts(rows) {
  const alerts = rows.filter((row) => row.status === "crit" || row.status === "warn").sort((a, b) => b.util - a.util);
  elements.alertCount.textContent = `${alerts.length} 件`;

  if (!alerts.length) {
    elements.alertsBody.innerHTML = `<div class="alerts-empty">逼迫しているモジュールはありません。</div>`;
    return;
  }

  const showServerBadge = isAllScope();
  elements.alertsBody.innerHTML = alerts
    .map(
      (row) => `<div class="alert-row rowh">
        <span class="status-dot" style="background:${row.color}"></span>
        <span class="alert-name">${escapeHtml(row.name)}${
          showServerBadge && row.serverName ? ` <span class="server-badge">${escapeHtml(row.serverName)}</span>` : ""
        }</span>
        <span class="pill" style="background:${row.pillBg};color:${row.color}">${escapeHtml(row.statusLabel)}</span>
        <span class="alert-count">${row.used}/${row.total}</span>
      </div>`,
    )
    .join("");
}

function filterFeaturesForDisplay(features, selectedFeatures) {
  if (!selectedFeatures.length) {
    return features;
  }
  const selected = new Set(selectedFeatures);
  return features.filter((feature) => selected.has(feature.name));
}

function syncModuleOptions(history, currentFeatures) {
  const featureNames = new Set(currentFeatures.map((feature) => feature.name));
  const fallback = defaultServerId();
  for (const snapshot of history) {
    const serverId = snapshot.serverId ?? fallback;
    if (state.selectedServer !== "all" && serverId !== state.selectedServer) {
      continue;
    }
    for (const feature of snapshot.features ?? []) {
      if (feature?.name) {
        featureNames.add(feature.name);
      }
    }
  }

  const sortedNames = [...featureNames].sort((left, right) => left.localeCompare(right, "ja"));
  const nextValues = state.selectedFeatures.filter((featureName) => sortedNames.includes(featureName));

  const optionHtml = sortedNames.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");

  if (elements.moduleSelect.innerHTML !== optionHtml) {
    elements.moduleSelect.innerHTML = optionHtml;
  }

  state.selectedFeatures = nextValues;
  for (const option of elements.moduleSelect.options) {
    option.selected = state.selectedFeatures.includes(option.value);
  }
}

/* ---- history / chart ---- */

function recordClientHistory(snapshot) {
  if (!snapshot) {
    return;
  }
  state.clientHistory.push(snapshot);
  if (state.clientHistory.length > CLIENT_HISTORY_LIMIT) {
    state.clientHistory.shift();
  }
}

function effectiveHistory() {
  if (state.history.length >= 2) {
    return [...state.history].reverse();
  }
  if (state.clientHistory.length >= 1) {
    return state.clientHistory;
  }
  return state.history.length ? [...state.history].reverse() : [];
}

function featureUsageOf(snapshot, featureName) {
  const feature = (snapshot.features ?? []).find((entry) => entry?.name === featureName);
  return feature?.used ?? 0;
}

function featureHistorySeries(featureName, serverId) {
  const fallback = defaultServerId();
  const points = effectiveHistory().filter((snapshot) => (snapshot.serverId ?? fallback) === (serverId ?? fallback));
  if (!points.length) {
    const current = state.currentFeatures.find((entry) => entry.name === featureName && entry.serverId === serverId);
    return [current?.used ?? 0];
  }
  return points.slice(-24).map((snapshot) => featureUsageOf(snapshot, featureName));
}

/**
 * 選択スコープからチャート系列を組み立てる。
 * - 単一サーバー: 総使用数1本、モジュール選択時はモジュールごと
 * - 全サーバー: サーバーごとに1本、モジュール選択時は「サーバー: モジュール」ごと
 * サーバー間でポーリング時刻は揃わないため、系列ごとに独立した点列にする。
 */
function buildScopedSeries(groups, selectedFeatures) {
  const series = [];
  let colorIndex = 0;
  const nextColor = () => CHART_COLORS[colorIndex++ % CHART_COLORS.length];
  const multiServer = state.selectedServer === "all" && groups.size > 1;
  const nameOf = (serverId) => state.servers.find((server) => server.id === serverId)?.name ?? serverId;

  for (const [serverId, snapshots] of groups) {
    const serverLabel = nameOf(serverId);
    if (!selectedFeatures.length) {
      series.push({
        name: multiServer ? serverLabel : "総使用数",
        color: nextColor(),
        points: snapshots.map((snapshot) => ({ at: snapshot.capturedAt, value: snapshot.totals?.inUse ?? 0 })),
      });
      continue;
    }
    for (const featureName of selectedFeatures) {
      const hasFeature = snapshots.some((snapshot) => (snapshot.features ?? []).some((f) => f?.name === featureName));
      if (!hasFeature) {
        continue;
      }
      series.push({
        name: multiServer ? `${serverLabel}: ${featureName}` : featureName,
        color: nextColor(),
        points: snapshots.map((snapshot) => ({ at: snapshot.capturedAt, value: featureUsageOf(snapshot, featureName) })),
      });
    }
  }
  return series;
}

function line(vals, w, h, times) {
  const n = vals.length;
  if (n === 0) {
    return { w, h, right: w - 8, points: "", area: "", max: 1, gridYs: [], xticks: [] };
  }
  const max = Math.max(1, ...vals);
  const pl = 8;
  const pr = 8;
  const pt = 12;
  const pb = 12;
  const xs = (i) => (n === 1 ? pl : pl + (i / (n - 1)) * (w - pl - pr));
  const ys = (v) => h - pb - (v / max) * (h - pt - pb);
  const pts = vals.map((v, i) => `${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).join(" ");
  const segments = vals.map((v, i) => `L${xs(i).toFixed(1)},${ys(v).toFixed(1)}`).join(" ");
  const area = `M${xs(0).toFixed(1)},${(h - pb).toFixed(1)} ${segments} L${xs(n - 1).toFixed(1)},${(h - pb).toFixed(1)} Z`;
  const gridYs = [0.28, 0.52, 0.76].map((f) => +(h * f).toFixed(1));
  const xticks = times ? [0, Math.floor(n / 3), Math.floor((2 * n) / 3), n - 1].map((i) => ({ label: times[i] })) : [];
  return { w, h, right: (w - pr).toFixed(1), points: pts, area, max, gridYs, xticks };
}

function buildSpark(vals, w, h) {
  const n = vals.length;
  if (n === 0) {
    return "";
  }
  const max = Math.max(1, ...vals);
  const p = 3;
  if (n === 1) {
    const y = (h - p - (vals[0] / max) * (h - 2 * p)).toFixed(1);
    return `${p},${y} ${(w - p).toFixed(1)},${y}`;
  }
  return vals.map((v, i) => `${(p + (i / (n - 1)) * (w - 2 * p)).toFixed(1)},${(h - p - (v / max) * (h - 2 * p)).toFixed(1)}`).join(" ");
}

function renderChart() {
  const groups = scopedHistoryByServer();
  const series = buildScopedSeries(groups, state.selectedFeatures);
  renderSeriesChart(series, {
    svg: elements.chartSvg,
    ticks: elements.chartTicks,
    legend: elements.chartLegend,
    meta: elements.chartMeta,
    metaText: (peak) => `24h · peak ${peak}`,
    width: 460,
    height: 155,
    emptyText: "ログがまだありません。",
  });
}

/**
 * 現在ビュー/履歴ビュー共通の折れ線チャート描画。
 * 系列が1本なら塗り付き、複数なら凡例付きのマルチラインにする。
 */
function renderSeriesChart(series, { svg, ticks, legend, meta, metaText, width, height, emptyText }) {
  const allVals = series.flatMap((entry) => entry.points.map((point) => point.value));
  const peak = allVals.length ? Math.max(...allVals) : 0;
  meta.textContent = metaText(peak);

  if (!series.length || series.every((entry) => entry.points.length === 0)) {
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
    svg.innerHTML = `<text x="12" y="${Math.round(height / 2)}" fill="var(--faint)" font-size="12">${escapeHtml(emptyText)}</text>`;
    ticks.innerHTML = "";
    legend.innerHTML = "";
    return;
  }

  if (series.length === 1) {
    const points = series[0].points;
    const chart = line(
      points.map((point) => point.value),
      width,
      height,
      points.map((point) => (width > 500 ? formatMdHm(point.at) : formatHm(point.at))),
    );
    svg.setAttribute("viewBox", `0 0 ${chart.w} ${chart.h}`);
    svg.innerHTML =
      svgGridLines(chart) +
      `<path d="${chart.area}" fill="var(--accent)" fill-opacity="0.10"></path>` +
      `<polyline points="${chart.points}" fill="none" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"></polyline>`;
    ticks.innerHTML = chart.xticks.map((tick) => `<span>${escapeHtml(tick.label ?? "")}</span>`).join("");
    legend.innerHTML = "";
    return;
  }

  const chart = buildMultiLine(series, width, height);
  svg.setAttribute("viewBox", `0 0 ${chart.w} ${chart.h}`);
  svg.innerHTML =
    svgGridLines(chart) +
    chart.lines
      .map((entry) => `<polyline points="${entry.points}" fill="none" stroke="${entry.color}" stroke-width="2" stroke-linejoin="round"></polyline>`)
      .join("");
  ticks.innerHTML = "";
  legend.innerHTML = chart.lines
    .map((entry) => {
      const latest = series.find((s) => s.name === entry.name)?.points.at(-1)?.value ?? 0;
      return `<span class="item"><span class="swatch" style="background:${entry.color}"></span>${escapeHtml(entry.name)}: ${latest}</span>`;
    })
    .join("");
}

function buildMultiLine(seriesList, w, h) {
  const allVals = seriesList.flatMap((entry) => entry.points.map((point) => point.value));
  const max = Math.max(1, ...allVals);
  const pl = 8;
  const pr = 8;
  const pt = 12;
  const pb = 12;
  const ys = (v) => h - pb - (v / max) * (h - pt - pb);
  const gridYs = [0.28, 0.52, 0.76].map((f) => +(h * f).toFixed(1));
  // 系列ごとに点数が異なる(サーバー間でポーリング時刻が揃わない)ため、x は系列単位で正規化する
  const lines = seriesList.map((entry) => {
    const n = entry.points.length;
    const xs = (i) => (n <= 1 ? pl : pl + (i / (n - 1)) * (w - pl - pr));
    return {
      name: entry.name,
      color: entry.color,
      points: entry.points.map((point, i) => `${xs(i).toFixed(1)},${ys(point.value).toFixed(1)}`).join(" "),
    };
  });
  return { w, h, right: (w - pr).toFixed(1), lines, max, gridYs };
}

function svgGridLines(chart) {
  return chart.gridYs
    .map((gy) => `<line x1="8" x2="${chart.right}" y1="${gy}" y2="${gy}" stroke="var(--line)" stroke-width="1"></line>`)
    .join("");
}

function countActiveUsers(features) {
  const uniq = new Set();
  for (const feature of features) {
    for (const user of feature.users ?? []) {
      uniq.add(`${user.user}@${user.host}`);
    }
  }
  return uniq.size;
}

/* ---- theme ---- */

function loadInitialTheme() {
  try {
    const stored = window.localStorage?.getItem("theme");
    if (stored === "light" || stored === "dark") {
      return stored;
    }
  } catch {
    // localStorage unavailable; fall through to default.
  }
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  elements.themeToggle.textContent = theme === "dark" ? "☀" : "◐";
  try {
    window.localStorage?.setItem("theme", theme);
  } catch {
    // ignore persistence failures (e.g. private browsing)
  }
}

/* ---- helpers ---- */

function selectedValues(select) {
  return [...select.selectedOptions].map((option) => option.value);
}

function showMessage(text) {
  elements.message.textContent = text;
  elements.message.hidden = false;
}

function hideMessage() {
  elements.message.hidden = true;
  elements.message.textContent = "";
}

function formatDateTime(value) {
  if (!value) {
    return "-";
  }
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatHm(value) {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/* ---- view switching ---- */

function switchView(view) {
  state.view = view;
  elements.viewCurrent.hidden = view !== "current";
  elements.viewHistory.hidden = view !== "history";
  elements.tabCurrent.classList.toggle("is-active", view === "current");
  elements.tabHistory.classList.toggle("is-active", view === "history");
  if (view === "history" && !state.histSnapshots.length) {
    void loadHistoryView();
  }
}

/* ---- settings modal ---- */

async function openSettings() {
  elements.settingsModal.hidden = false;
  hideSettingsMessage();
  try {
    const { settings, effective } = await fetchJson("/api/config");
    state.editServers = (settings.servers ?? effective.servers ?? []).map((server) => ({
      id: server.id ?? "",
      name: server.name ?? "",
      license: server.license ?? "",
      featureFilter: server.featureFilter ?? "",
    }));
    if (!state.editServers.length) {
      state.editServers.push({ id: "", name: "", license: "", featureFilter: "" });
    }
    renderServerList();
    elements.setLmutilPath.value = settings.lmutilPath ?? effective.lmutilPath ?? "";
    elements.setPollInterval.value = settings.pollIntervalSeconds ?? effective.pollIntervalSeconds ?? 60;
    elements.setLogDir.value = settings.logDir ?? effective.logDir ?? "";
    elements.setIncludeRaw.checked = settings.includeRaw ?? effective.includeRaw ?? false;
  } catch (error) {
    showSettingsMessage(`設定の読み込みに失敗しました: ${error.message}`, true);
  }

  if (window.native) {
    elements.browseLmutil.hidden = false;
    elements.browseLogDir.hidden = false;
    elements.autoStartRow.hidden = false;
    try {
      elements.setAutoStart.checked = Boolean(await window.native.getAutoStart?.());
    } catch {
      // 自動起動状態が取得できなくても設定画面は使える
    }
  }
}

function closeSettings() {
  elements.settingsModal.hidden = true;
}

function renderServerList() {
  elements.serverList.innerHTML = state.editServers
    .map(
      (server, index) => `<div class="server-row">
        <input type="text" class="input" data-index="${index}" data-field="name" value="${escapeHtml(server.name)}" placeholder="名前 (例: 本社)" aria-label="サーバー名" />
        <input type="text" class="input mono" data-index="${index}" data-field="license" value="${escapeHtml(server.license)}" placeholder="27000@license-server" aria-label="接続先" />
        <input type="text" class="input mono" data-index="${index}" data-field="featureFilter" value="${escapeHtml(server.featureFilter)}" placeholder="Featureフィルター (任意)" aria-label="Featureフィルター" />
        <button type="button" class="icon-btn server-remove" data-remove="${index}" aria-label="このサーバーを削除" title="削除">✕</button>
      </div>`,
    )
    .join("");
}

async function saveSettings() {
  elements.settingsSave.disabled = true;
  hideSettingsMessage();
  try {
    const body = {
      servers: state.editServers
        .map((server) => ({
          id: server.id.trim(),
          name: server.name.trim(),
          license: server.license.trim(),
          featureFilter: server.featureFilter.trim(),
        }))
        .filter((server) => server.name || server.license || server.featureFilter),
      lmutilPath: elements.setLmutilPath.value.trim(),
      pollIntervalSeconds: Number.parseInt(elements.setPollInterval.value, 10),
      logDir: elements.setLogDir.value.trim(),
      includeRaw: elements.setIncludeRaw.checked,
    };
    const response = await fetch("/api/config", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error ?? `${response.status} ${response.statusText}`);
    }

    if (window.native && !elements.autoStartRow.hidden) {
      await window.native.setAutoStart?.(elements.setAutoStart.checked);
    }

    showSettingsMessage(
      result.restartRequired ? "保存しました。ポート/ホストの変更はアプリ再起動後に反映されます。" : "保存しました。設定は即時反映されます。",
      false,
    );
    await refresh();
  } catch (error) {
    showSettingsMessage(`保存に失敗しました: ${error.message}`, true);
  } finally {
    elements.settingsSave.disabled = false;
  }
}

function showSettingsMessage(text, isError) {
  elements.settingsMessage.textContent = text;
  elements.settingsMessage.hidden = false;
  elements.settingsMessage.classList.toggle("message-ok", !isError);
}

function hideSettingsMessage() {
  elements.settingsMessage.hidden = true;
  elements.settingsMessage.textContent = "";
}

/* ---- history view ---- */

function initHistoryDates() {
  applyHistoryPreset(6);
}

function applyHistoryPreset(days) {
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  elements.histFrom.value = toDateInputValue(from);
  elements.histTo.value = toDateInputValue(to);
  if (state.view === "history") {
    void loadHistoryView();
  }
}

async function loadHistoryView() {
  const from = elements.histFrom.value;
  const to = elements.histTo.value;
  if (!from || !to) {
    showHistoryMessage("期間を指定してください。");
    return;
  }

  elements.histApply.disabled = true;
  try {
    const server = encodeURIComponent(state.selectedServer);
    state.histSnapshots = await fetchJson(`/api/history/range?from=${from}&to=${to}&server=${server}`);
    hideHistoryMessage();
    if (!state.histSnapshots.length) {
      showHistoryMessage("指定期間にログがありません。");
    }
    syncHistoryModuleOptions();
    renderHistoryChart();
    renderHistoryAggregate();
    await renderHistoryUsers(from, to);
  } catch (error) {
    showHistoryMessage(`履歴の取得に失敗しました: ${error.message}`);
  } finally {
    elements.histApply.disabled = false;
  }
}

function syncHistoryModuleOptions() {
  const names = new Set();
  for (const snapshot of state.histSnapshots) {
    for (const feature of snapshot.features ?? []) {
      if (feature?.name) {
        names.add(feature.name);
      }
    }
  }
  const sorted = [...names].sort((a, b) => a.localeCompare(b, "ja"));
  state.histSelectedFeatures = state.histSelectedFeatures.filter((name) => sorted.includes(name));
  elements.histModuleSelect.innerHTML = sorted.map((name) => `<option value="${escapeHtml(name)}">${escapeHtml(name)}</option>`).join("");
  for (const option of elements.histModuleSelect.options) {
    option.selected = state.histSelectedFeatures.includes(option.value);
  }
}

function renderHistoryChart() {
  const fallback = defaultServerId();
  const groups = new Map();
  for (const snapshot of state.histSnapshots) {
    const serverId = snapshot.serverId ?? fallback;
    let list = groups.get(serverId);
    if (!list) {
      list = [];
      groups.set(serverId, list);
    }
    list.push(snapshot);
  }
  for (const [serverId, list] of groups) {
    groups.set(serverId, downsample(list, 240));
  }

  const series = buildScopedSeries(groups, state.histSelectedFeatures);
  renderSeriesChart(series, {
    svg: elements.histChartSvg,
    ticks: elements.histChartTicks,
    legend: elements.histChartLegend,
    meta: elements.histChartMeta,
    metaText: (peak) => `${state.histSnapshots.length} samples · peak ${peak}`,
    width: 760,
    height: 240,
    emptyText: "指定期間にログがありません。",
  });
}

function renderHistoryAggregate() {
  const unit = elements.histUnit.value || "day";
  const { buckets } = aggregateSnapshots(state.histSnapshots, unit);
  elements.histAggMeta.textContent = buckets.length ? `${buckets.length} ${unit === "day" ? "日" : unit === "week" ? "週" : "月"}` : "-";

  if (!buckets.length) {
    elements.histAggRows.innerHTML = `<tr class="empty-row"><td colspan="5">指定期間にログがありません。</td></tr>`;
    return;
  }

  elements.histAggRows.innerHTML = buckets
    .map(
      (bucket) => `<tr class="rowh">
        <td class="mono">${escapeHtml(bucket.key)}</td>
        <td class="num">${bucket.samples}</td>
        <td class="num">${bucket.avgInUse}</td>
        <td class="num">${bucket.peakInUse}</td>
        <td class="num">${bucket.avgUtilization}%</td>
      </tr>`,
    )
    .join("");
}

// サーバー側 aggregateUsage(AcrossServers) と同じバケット計算(総計のみ)を
// クライアントでも行い、集計単位の切替を再フェッチなしで反映する。
// 複数サーバー時はサーバーごとに平均を出してからバケット単位で合算する
// (ポーリング時刻が揃わないため peak は各サーバーピークの和=近似)。
function aggregateSnapshots(snapshots, unit) {
  const fallback = defaultServerId();
  const perServer = new Map();

  for (const snapshot of snapshots) {
    const date = String(snapshot.capturedAt ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      continue;
    }
    const key = unit === "day" ? date : unit === "month" ? date.slice(0, 7) : isoWeekKey(date);
    const serverId = snapshot.serverId ?? fallback;
    const bucketKey = `${serverId} ${key}`;
    let bucket = perServer.get(bucketKey);
    if (!bucket) {
      bucket = { key, samples: 0, sumInUse: 0, sumIssued: 0, peakInUse: 0 };
      perServer.set(bucketKey, bucket);
    }
    const inUse = snapshot.totals?.inUse ?? 0;
    bucket.samples += 1;
    bucket.sumInUse += inUse;
    bucket.sumIssued += snapshot.totals?.issued ?? 0;
    bucket.peakInUse = Math.max(bucket.peakInUse, inUse);
  }

  const merged = new Map();
  for (const bucket of perServer.values()) {
    let entry = merged.get(bucket.key);
    if (!entry) {
      entry = { key: bucket.key, samples: 0, avgInUse: 0, avgIssued: 0, peakInUse: 0 };
      merged.set(bucket.key, entry);
    }
    entry.samples += bucket.samples;
    entry.avgInUse += bucket.sumInUse / bucket.samples;
    entry.avgIssued += bucket.sumIssued / bucket.samples;
    entry.peakInUse += bucket.peakInUse;
  }

  return {
    buckets: [...merged.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((entry) => ({
        key: entry.key,
        samples: entry.samples,
        avgInUse: Math.round(entry.avgInUse * 100) / 100,
        peakInUse: entry.peakInUse,
        avgUtilization: entry.avgIssued > 0 ? Math.round((entry.avgInUse / entry.avgIssued) * 10000) / 100 : 0,
      })),
  };
}

function isoWeekKey(date) {
  const [year, month, day] = date.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeek = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - dayOfWeek);
  const isoYear = utc.getUTCFullYear();
  const week = Math.ceil(((utc - Date.UTC(isoYear, 0, 1)) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

async function renderHistoryUsers(from, to) {
  const stats = await fetchJson(`/api/history/users?from=${from}&to=${to}&server=${encodeURIComponent(state.selectedServer)}`);
  elements.histUserMeta.textContent = `${stats.users.length} 名`;

  if (!stats.users.length) {
    elements.histUserRows.innerHTML = `<tr class="empty-row"><td colspan="3">データがありません。</td></tr>`;
    return;
  }

  elements.histUserRows.innerHTML = stats.users
    .slice(0, 50)
    .map((user) => {
      const features = user.features
        .slice(0, 3)
        .map((feature) => `${feature.name} (${feature.estimatedHours}h)`)
        .join(", ");
      return `<tr class="rowh">
        <td class="mono">${escapeHtml(user.key)}</td>
        <td class="num">${user.estimatedHours}</td>
        <td>${escapeHtml(features)}</td>
      </tr>`;
    })
    .join("");
}

function exportHistoryCsv() {
  const from = elements.histFrom.value;
  const to = elements.histTo.value;
  if (!from || !to) {
    showHistoryMessage("期間を指定してください。");
    return;
  }
  window.location.assign(`/api/history/export?from=${from}&to=${to}&server=${encodeURIComponent(state.selectedServer)}`);
}

function downsample(items, maxCount) {
  if (items.length <= maxCount) {
    return items;
  }
  const step = items.length / maxCount;
  const sampled = [];
  for (let i = 0; i < maxCount; i++) {
    sampled.push(items[Math.floor(i * step)]);
  }
  sampled[sampled.length - 1] = items[items.length - 1];
  return sampled;
}

function toDateInputValue(date) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function formatMdHm(value) {
  if (!value) {
    return "";
  }
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function showHistoryMessage(text) {
  elements.histMessage.textContent = text;
  elements.histMessage.hidden = false;
}

function hideHistoryMessage() {
  elements.histMessage.hidden = true;
  elements.histMessage.textContent = "";
}
