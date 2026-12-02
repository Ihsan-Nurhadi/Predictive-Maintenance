import { loadUnitsConfig } from "/js/units.js";
import { initMotor3D, MOTOR_PARTS } from "/js/motor3d.js";

const PARAM_KEYS = [
  "temperature",
  "speed_x",
  "speed_y",
  "speed_z",
  "displacement_x",
  "displacement_z",
  "noise",
];

const CHART_KEYS = [
  ...PARAM_KEYS,
  "voltage",
  "current",
  "frequency",
];

const CHART_COLORS = {
  temperature: "#dc2626",
  speed_x: "#1d4ed8",
  speed_y: "#0284c7",
  speed_z: "#0f766e",
  displacement_x: "#7c3aed",
  displacement_z: "#6d28d9",
  noise: "#d97706",
  voltage: "#059669",
  current: "#e11d48",
  frequency: "#2563eb",
};

const LIVE_WINDOW_MS = 60 * 1000;
const GAP_THRESHOLD_MS = 6000;
const NO_DATA_TIMEOUT_MS = 8000;

const state = {
  motorId: "motor-01",
  motorsMap: {},
  range: "live", // 'live' | '15m' | '1h' | '24h'
  paused: false,
  units: null,
  thresholds: {
    temperature: { warning_value: 70, critical_value: 85 },
    vibration: { warning_value: 4.5, critical_value: 7.1 },
  },
  records: [],
  sparklines: {},
  charts: {},
  lastMessageAt: 0,
  mqttConnected: false,
  motor3d: null,
  mcbStatus: true,
};

// DOM references
const sidebarMotorBadge = document.getElementById("sidebar-motor-badge");
const motorSelect = document.getElementById("motor-select");
const scenarioSelect = document.getElementById("scenario-select");
const mcbToggleBtn = document.getElementById("mcb-toggle-btn");
const mcbBtnText = document.getElementById("mcb-btn-text");
const connBadge = document.getElementById("conn-badge");
const connText = document.getElementById("conn-text");
const lastUpdateEl = document.getElementById("last-update");
const noDataBanner = document.getElementById("no-data-banner");
const pauseBtn = document.getElementById("pause-btn");
const exportBtn = document.getElementById("export-csv-btn");
const themeToggle = document.getElementById("theme-toggle");
const rangeButtons = document.querySelectorAll("#range-buttons button");
const chartsGrid = document.getElementById("charts-grid");
const sparklineList = document.getElementById("sparkline-list");
const navItems = document.querySelectorAll(".sidebar-nav .nav-item");
const viewPanels = document.querySelectorAll(".view-panel");

function formatTimeLabel(date) {
  return date.toLocaleTimeString("id-ID", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function computeVibrationRms(d) {
  return Math.sqrt((d.speed_x ** 2 + d.speed_y ** 2 + d.speed_z ** 2) / 3);
}

function updateElectricalUI(telemetry) {
  if (!telemetry || !state.units) return;
  const p = state.units.parameters;

  const vMeta = p.voltage || { unit: "V", decimals: 1 };
  const cMeta = p.current || { unit: "A", decimals: 2 };
  const fMeta = p.frequency || { unit: "Hz", decimals: 2 };

  document.getElementById("elec-voltage-unit").textContent = vMeta.unit;
  document.getElementById("elec-current-unit").textContent = cMeta.unit;
  document.getElementById("elec-frequency-unit").textContent = fMeta.unit;

  document.getElementById("elec-voltage").textContent =
    typeof telemetry.voltage === "number" ? telemetry.voltage.toFixed(vMeta.decimals) : "—";
  document.getElementById("elec-current").textContent =
    typeof telemetry.current === "number" ? telemetry.current.toFixed(cMeta.decimals) : "—";
  document.getElementById("elec-frequency").textContent =
    typeof telemetry.frequency === "number" ? telemetry.frequency.toFixed(fMeta.decimals) : "—";

  const isOn = telemetry.mcb_status !== false;
  state.mcbStatus = isOn;
  mcbToggleBtn.className = `mcb-switch ${isOn ? "mcb-on" : "mcb-off"}`;
  mcbToggleBtn.setAttribute("aria-checked", isOn ? "true" : "false");
  mcbBtnText.className = `mcb-state-label ${isOn ? "mcb-on" : "mcb-off"}`;
  mcbBtnText.textContent = isOn ? "ON" : "OFF";
}

function selectPartUI(partKey) {
  const part = MOTOR_PARTS[partKey] || MOTOR_PARTS.all;
  document.querySelectorAll("#part-pills .pill-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.part === partKey);
  });
  document.getElementById("insp-part-focus").textContent = part.label;
  document.getElementById("inspection-subtitle").textContent = `Unit ${state.motorId} · ${part.label}`;
}

function updateStatusUI(vibStatus, tempStatus, vibRms, tempVal) {
  const speedUnit = state.units.parameters.speed_x.unit;
  const tempUnit = state.units.parameters.temperature.unit;

  const normVib = ["normal", "warning", "critical"].includes(vibStatus) ? vibStatus : "normal";
  const normTemp = ["normal", "warning", "critical"].includes(tempStatus) ? tempStatus : "normal";

  // Mini pills in right panel
  const miniVib = document.getElementById("mini-pill-vib");
  const miniTemp = document.getElementById("mini-pill-temp");
  miniVib.className = `mini-status-pill ${normVib}`;
  miniVib.textContent = `Vib: ${normVib.toUpperCase()}`;
  miniTemp.className = `mini-status-pill ${normTemp}`;
  miniTemp.textContent = `Temp: ${normTemp.toUpperCase()}`;

  // Inspection strip values
  document.getElementById("insp-vib-rms").textContent =
    vibRms !== null ? `${vibRms.toFixed(2)} ${speedUnit}` : "—";
  document.getElementById("insp-temp").textContent =
    tempVal !== null ? `${tempVal.toFixed(1)} ${tempUnit}` : "—";

  // Full Status Cards (Tab 3)
  updateFullStatusCard(
    "vibration",
    vibRms !== null ? vibRms.toFixed(2) : "—",
    normVib,
    state.thresholds.vibration,
    speedUnit
  );
  updateFullStatusCard(
    "temperature",
    tempVal !== null ? tempVal.toFixed(1) : "—",
    normTemp,
    state.thresholds.temperature,
    tempUnit
  );

  if (state.motor3d) {
    state.motor3d.setFaultState({
      vibrationStatus: normVib,
      temperatureStatus: normTemp,
    });
  }
}

function updateFullStatusCard(type, valueText, statusStr, thresholdObj, unitStr) {
  const card = document.getElementById(`card-${type}`);
  const valEl = document.getElementById(`val-${type}`);
  const threshEl = document.getElementById(`thresh-${type}`);
  const pill = document.getElementById(`pill-${type}`);
  const textEl = document.getElementById(`text-${type}`);

  card.className = `status-card ${statusStr}`;
  pill.className = `status-pill ${statusStr}`;

  const iconSpan = pill.querySelector("span[aria-hidden]");
  if (statusStr === "normal") iconSpan.innerHTML = "&#10003;";
  else if (statusStr === "warning") iconSpan.innerHTML = "&#9888;";
  else iconSpan.innerHTML = "&#10006;";

  textEl.textContent = statusStr.toUpperCase();
  valEl.textContent = `${valueText} ${unitStr}`;
  if (thresholdObj) {
    threshEl.textContent = `Warning: ${thresholdObj.warning_value} ${unitStr} | Critical: ${thresholdObj.critical_value} ${unitStr}`;
  }
}

function buildAnnotationsForParam(key) {
  const annotations = {};
  let cfg = null;
  if (key === "temperature") cfg = state.thresholds.temperature;
  else if (key === "speed_x" || key === "speed_y" || key === "speed_z") {
    cfg = state.thresholds.vibration;
  }
  if (!cfg) return annotations;

  annotations.warningLine = {
    type: "line",
    yMin: cfg.warning_value,
    yMax: cfg.warning_value,
    borderColor: "#d97706",
    borderWidth: 1.5,
    borderDash: [5, 5],
    label: {
      display: true,
      content: `Warn (${cfg.warning_value})`,
      position: "end",
      backgroundColor: "#fef3c7",
      color: "#92400e",
      font: { size: 10 },
    },
  };

  annotations.criticalLine = {
    type: "line",
    yMin: cfg.critical_value,
    yMax: cfg.critical_value,
    borderColor: "#dc2626",
    borderWidth: 1.5,
    borderDash: [5, 5],
    label: {
      display: true,
      content: `Crit (${cfg.critical_value})`,
      position: "end",
      backgroundColor: "#fee2e2",
      color: "#991b1b",
      font: { size: 10 },
    },
  };
  return annotations;
}

function createSparklinesAndCharts() {
  sparklineList.innerHTML = "";
  chartsGrid.innerHTML = "";
  state.sparklines = {};
  state.charts = {};

  for (const key of PARAM_KEYS) {
    const meta = state.units.parameters[key];
    const color = CHART_COLORS[key] || "#1d4ed8";

    const sparkCard = document.createElement("div");
    sparkCard.className = "spark-card";
    sparkCard.innerHTML = `
      <div class="spark-head">
        <span class="spark-label">
          <span class="spark-swatch" style="background:${color}"></span>
          <span>${meta.label}</span>
        </span>
      </div>
      <div class="spark-val-row">
        <span class="spark-val" id="spark-val-${key}">—</span>
        <span class="spark-unit">${meta.unit}</span>
      </div>
      <div class="spark-canvas-wrap">
        <canvas id="spark-canvas-${key}"></canvas>
      </div>
    `;
    sparklineList.appendChild(sparkCard);

    const sCtx = document.getElementById(`spark-canvas-${key}`).getContext("2d");
    state.sparklines[key] = new Chart(sCtx, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            data: [],
            borderColor: color,
            borderWidth: 1.6,
            pointRadius: 0,
            tension: 0.25,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: { legend: { display: false }, tooltip: { enabled: false } },
        scales: { x: { display: false }, y: { display: false } },
      },
    });
  }

  for (const key of CHART_KEYS) {
    const meta = state.units.parameters[key];
    const color = CHART_COLORS[key] || "#1d4ed8";

    const chartCard = document.createElement("article");
    chartCard.className = "chart-card";
    chartCard.innerHTML = `
      <div class="chart-card-head">
        <span class="chart-title">${meta.label} (${meta.unit})</span>
        <span class="chart-current" id="cur-${key}">— ${meta.unit}</span>
      </div>
      <div class="chart-wrap">
        <canvas id="chart-${key}"></canvas>
      </div>
    `;
    chartsGrid.appendChild(chartCard);

    const ctx = document.getElementById(`chart-${key}`).getContext("2d");
    state.charts[key] = new Chart(ctx, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: `${meta.label} (${meta.unit})`,
            data: [],
            borderColor: color,
            backgroundColor: "transparent",
            borderWidth: 2,
            pointRadius: 0,
            pointHitRadius: 8,
            tension: 0.15,
            spanGaps: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctxItem) => {
                const val = ctxItem.parsed.y;
                if (val === null || val === undefined) return "Tidak ada data";
                return `${meta.label}: ${val.toFixed(meta.decimals)} ${meta.unit}`;
              },
            },
          },
          annotation: { annotations: buildAnnotationsForParam(key) },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 6, font: { size: 11 } }, grid: { display: false } },
          y: { title: { display: true, text: meta.unit, font: { size: 11 } }, ticks: { font: { size: 11 } } },
        },
      },
    });
  }
}

function renderRecordsToCharts() {
  const labels = [];
  const series = {};
  for (const key of CHART_KEYS) series[key] = [];

  for (let i = 0; i < state.records.length; i++) {
    const rec = state.records[i];
    if (i > 0 && state.range === "live" && rec.tsMs - state.records[i - 1].tsMs > GAP_THRESHOLD_MS) {
      labels.push("—");
      for (const key of CHART_KEYS) series[key].push(null);
    }
    labels.push(formatTimeLabel(rec.date));
    for (const key of CHART_KEYS) series[key].push(rec[key] ?? null);
  }

  const latest = state.records[state.records.length - 1];
  const sparkSliceStart = Math.max(0, labels.length - 30);

  for (const key of CHART_KEYS) {
    const meta = state.units.parameters[key];
    const chart = state.charts[key];
    chart.data.labels = labels;
    chart.data.datasets[0].data = series[key];
    chart.update("none");

    const curEl = document.getElementById(`cur-${key}`);
    if (latest && typeof latest[key] === "number") {
      curEl.textContent = `${latest[key].toFixed(meta.decimals)} ${meta.unit}`;
    } else {
      curEl.textContent = `— ${meta.unit}`;
    }
  }

  for (const key of PARAM_KEYS) {
    const meta = state.units.parameters[key];
    const spark = state.sparklines[key];
    spark.data.labels = labels.slice(sparkSliceStart);
    spark.data.datasets[0].data = series[key].slice(sparkSliceStart);
    spark.update("none");

    const sparkValEl = document.getElementById(`spark-val-${key}`);
    if (latest && typeof latest[key] === "number") {
      sparkValEl.textContent = latest[key].toFixed(meta.decimals);
    } else {
      sparkValEl.textContent = "—";
    }
  }

  if (latest) {
    updateElectricalUI(latest);
  }
}

function refreshChartAnnotations() {
  for (const key of PARAM_KEYS) {
    const chart = state.charts[key];
    if (chart) {
      chart.options.plugins.annotation.annotations = buildAnnotationsForParam(key);
      chart.update("none");
    }
  }
}

async function fetchMotors() {
  try {
    const res = await fetch("/api/motors/");
    if (!res.ok) return;
    const data = await res.json();
    const list = data.results || data;
    if (Array.isArray(list) && list.length > 0) {
      motorSelect.innerHTML = "";
      state.motorsMap = {};
      for (const m of list) {
        state.motorsMap[m.motor_id] = m;
        const opt = document.createElement("option");
        opt.value = m.motor_id;
        opt.textContent = `${m.motor_id} — ${m.name}`;
        motorSelect.appendChild(opt);
      }
      if (!state.motorsMap[state.motorId]) state.motorId = list[0].motor_id;
      motorSelect.value = state.motorId;
      updateMotorMetadataUI();
    }
  } catch (err) {
    console.warn("Unable to load motors:", err.message);
  }
}

function updateMotorMetadataUI() {
  const m = state.motorsMap[state.motorId];
  sidebarMotorBadge.textContent = state.motorId;
  document.getElementById("insp-motor-id").textContent = state.motorId;
  document.getElementById("insp-location").textContent = m ? m.location || "—" : "—";
  document.getElementById("device-motor-id").value = state.motorId;
  document.getElementById("device-name").value = m ? m.name || "" : "";
  document.getElementById("device-location").value = m ? m.location || "" : "";
  selectPartUI("all");
}

async function fetchMqttConfig() {
  try {
    const res = await fetch("/api/mqtt-config/");
    if (!res.ok) return;
    const cfg = await res.json();
    document.getElementById("mqtt-host").value = cfg.host || "";
    document.getElementById("mqtt-port").value = cfg.port || 1883;
    document.getElementById("mqtt-username").value = cfg.username || "";
    document.getElementById("mqtt-password").value = cfg.password || "";
    document.getElementById("mqtt-topic").value = cfg.topic || "factory/motor/+/telemetry";
    document.getElementById("mqtt-enabled").checked = cfg.enabled !== false;
    document.getElementById("sys-active-topic").textContent = cfg.topic || "factory/motor/+/telemetry";
  } catch (err) {
    console.warn("Unable to load MQTT config:", err.message);
  }
}

async function fetchThresholdsAndLatest() {
  try {
    const res = await fetch(`/api/motors/${encodeURIComponent(state.motorId)}/latest/`);
    if (!res.ok) return;
    const data = await res.json();

    if (Array.isArray(data.thresholds)) {
      const tbody = document.getElementById("thresholds-body");
      tbody.innerHTML = "";
      for (const t of data.thresholds) {
        state.thresholds[t.parameter] = {
          warning_value: t.warning_value,
          critical_value: t.critical_value,
        };
        const tr = document.createElement("tr");
        tr.innerHTML = `<td>${t.parameter}</td><td>${t.warning_value}</td><td>${t.critical_value}</td>`;
        tbody.appendChild(tr);
      }
      refreshChartAnnotations();
    }

    if (data.telemetry) {
      const vibRms = computeVibrationRms(data.telemetry);
      const vibStatus = data.status ? data.status.vibration_status : "normal";
      const tempStatus = data.status ? data.status.temperature_status : "normal";
      updateStatusUI(vibStatus, tempStatus, vibRms, data.telemetry.temperature);
      updateElectricalUI(data.telemetry);
      lastUpdateEl.textContent = `Update terakhir: ${formatTimeLabel(new Date(data.telemetry.timestamp))}`;
    }
  } catch (err) {
    console.warn("Unable to load latest motor state:", err.message);
  }
}

async function fetchStatusHistory() {
  const tbody = document.getElementById("status-history-body");
  try {
    const res = await fetch(`/api/motors/${encodeURIComponent(state.motorId)}/status-history/?limit=50`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rows = data.results || data;
    if (!rows.length) {
      tbody.innerHTML = `<tr><td colspan="4" class="topbar-muted">Belum ada riwayat status.</td></tr>`;
      return;
    }
    tbody.innerHTML = rows
      .map(
        (r) => `
      <tr>
        <td>${new Date(r.timestamp).toLocaleString("id-ID")}</td>
        <td>${r.motor_id}</td>
        <td><span class="mini-status-pill ${r.vibration_status}">${r.vibration_status.toUpperCase()}</span></td>
        <td><span class="mini-status-pill ${r.temperature_status}">${r.temperature_status.toUpperCase()}</span></td>
      </tr>`
      )
      .join("");
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="4" class="topbar-muted">Gagal memuat riwayat status.</td></tr>`;
  }
}

async function checkApiHealth() {
  const el = document.getElementById("sys-api-health");
  try {
    const res = await fetch("/api/health/");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    el.textContent = data.status === "ok" ? "Sehat (SQLite OK)" : "Bermasalah";
  } catch {
    el.textContent = "Tidak Terjangkau";
  }
}

async function loadHistoryForRange(range) {
  const encodedId = encodeURIComponent(state.motorId);
  let url = `/api/motors/${encodedId}/telemetry/?limit=60`;

  if (range !== "live") {
    const now = new Date();
    let minutes = 15;
    if (range === "1h") minutes = 60;
    else if (range === "24h") minutes = 24 * 60;

    const fromDate = new Date(now.getTime() - minutes * 60 * 1000);
    url = `/api/motors/${encodedId}/telemetry/?from=${encodeURIComponent(
      fromDate.toISOString()
    )}&to=${encodeURIComponent(now.toISOString())}&limit=1000`;
  }

  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rows = (data.results || data).slice().reverse();

    state.records = rows.map((r) => {
      const d = new Date(r.timestamp);
      return { ...r, date: d, tsMs: d.getTime() };
    });

    renderRecordsToCharts();
  } catch (err) {
    console.warn("History fetch error:", err.message);
  }
}

function exportCsv() {
  if (state.records.length === 0) {
    alert("Belum ada data untuk diekspor.");
    return;
  }
  const headers = ["timestamp", "motor_id", ...CHART_KEYS, "mcb_status"];
  const lines = [headers.join(",")];
  for (const r of state.records) {
    lines.push([
      r.date.toISOString(),
      r.motor_id || state.motorId,
      ...CHART_KEYS.map((k) => r[k] ?? ""),
      r.mcb_status !== false ? "ON" : "OFF",
    ].join(","));
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${state.motorId}-${state.range}-${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function init() {
  state.units = await loadUnitsConfig();
  createSparklinesAndCharts();

  state.motor3d = initMotor3D({
    onPartSelect: (partKey) => selectPartUI(partKey),
  });

  await fetchMotors();
  await fetchMqttConfig();
  await fetchThresholdsAndLatest();
  await loadHistoryForRange("live");
  await fetchStatusHistory();
  await checkApiHealth();

  // Part focus pills & 3D controls
  document.querySelectorAll("#part-pills .pill-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const partKey = btn.dataset.part;
      selectPartUI(partKey);
      state.motor3d.focusPart(partKey);
    });
  });

  document.getElementById("cam-reset").addEventListener("click", () => {
    selectPartUI("all");
    state.motor3d.resetView();
  });
  document.getElementById("cam-zoom-in").addEventListener("click", () => state.motor3d.zoomIn());
  document.getElementById("cam-zoom-out").addEventListener("click", () => state.motor3d.zoomOut());

  // Animated sidebar toggle
  const appShell = document.querySelector(".app-shell");
  const sidebarEl = document.querySelector(".sidebar");
  const sidebarToggle = document.getElementById("sidebar-toggle");
  sidebarToggle.addEventListener("click", () => {
    appShell.classList.toggle("sidebar-collapsed");
    setTimeout(() => state.motor3d.resize(), 300);
  });
  sidebarEl.addEventListener("transitionend", () => state.motor3d.resize());

  // Sidebar navigation
  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      const target = item.dataset.view;
      navItems.forEach((n) => n.classList.toggle("active", n === item));
      viewPanels.forEach((p) => p.classList.toggle("active", p.id === `view-${target}`));
      if (target === "overview") state.motor3d.resize();
      if (target === "status") fetchStatusHistory();
      if (target === "system") checkApiHealth();
    });
  });

  // Socket.IO live relay
  const socket = io();
  socket.on("mqtt:connection", ({ connected }) => {
    state.mqttConnected = Boolean(connected);
    connBadge.className = `conn-badge ${connected ? "online" : "offline"}`;
    connText.textContent = connected ? "MQTT: Terhubung" : "MQTT: Terputus";
    document.getElementById("sys-mqtt-state").textContent = connected ? "Terhubung" : "Terputus";
  });

  socket.on("motor:telemetry", (payload) => {
    if (!payload) return;
    // Auto-add newly arrived motor_id to selector if not yet listed
    if (payload.motor_id && !state.motorsMap[payload.motor_id]) {
      fetchMotors();
    }
    if (payload.motor_id !== state.motorId) return;
    state.lastMessageAt = Date.now();
    noDataBanner.classList.remove("visible");

    const d = new Date(payload.timestamp);
    lastUpdateEl.textContent = `Update terakhir: ${formatTimeLabel(d)}`;

    const vibRms = computeVibrationRms(payload);
    document.getElementById("insp-vib-rms").textContent = `${vibRms.toFixed(2)} ${state.units.parameters.speed_x.unit}`;
    document.getElementById("insp-temp").textContent = `${payload.temperature.toFixed(1)} ${state.units.parameters.temperature.unit}`;
    if (payload.zone) {
      document.getElementById("insp-location").textContent = `Zone ${payload.zone}`;
    }
    updateElectricalUI(payload);

    if (state.paused || state.range !== "live") return;

    state.records.push({ ...payload, date: d, tsMs: d.getTime() });
    const cutoff = Date.now() - LIVE_WINDOW_MS;
    while (state.records.length > 0 && state.records[0].tsMs < cutoff) {
      state.records.shift();
    }
    renderRecordsToCharts();
  });

  socket.on("motor:status", (payload) => {
    if (!payload || payload.motor_id !== state.motorId) return;
    const latest = state.records[state.records.length - 1];
    const vibRms = latest ? computeVibrationRms(latest) : null;
    const tempVal = latest ? latest.temperature : null;
    updateStatusUI(payload.vibration_status, payload.temperature_status, vibRms, tempVal);
  });

  setInterval(() => {
    if (state.range === "live" && !state.paused) {
      const elapsed = Date.now() - state.lastMessageAt;
      if (state.lastMessageAt > 0 && elapsed > NO_DATA_TIMEOUT_MS) {
        noDataBanner.classList.add("visible");
      }
    } else {
      noDataBanner.classList.remove("visible");
    }
  }, 2000);

  // Fallback 5s REST API polling when MQTT live stream is not active (e.g. local auto_inject)
  setInterval(async () => {
    if (state.range === "live" && !state.paused && !state.mqttConnected) {
      await fetchThresholdsAndLatest();
      await loadHistoryForRange("live");
    }
  }, 5000);

  motorSelect.addEventListener("change", async () => {
    state.motorId = motorSelect.value;
    state.records = [];
    updateMotorMetadataUI();
    await fetchThresholdsAndLatest();
    await loadHistoryForRange(state.range);
    await fetchStatusHistory();
  });

  scenarioSelect.addEventListener("change", async () => {
    const scenario = scenarioSelect.value;
    scenarioSelect.disabled = true;
    try {
      const res = await fetch(`/api/motors/${encodeURIComponent(state.motorId)}/simulate/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scenario }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await fetchThresholdsAndLatest();
      await loadHistoryForRange(state.range);
      await fetchStatusHistory();
    } catch (err) {
      console.error("Simulation error:", err.message);
      alert("Gagal menjalankan simulasi. Pastikan backend Django berjalan.");
    } finally {
      scenarioSelect.disabled = false;
    }
  });

  mcbToggleBtn.addEventListener("click", async () => {
    const nextState = !state.mcbStatus;
    mcbToggleBtn.disabled = true;
    try {
      const res = await fetch(`/api/motors/${encodeURIComponent(state.motorId)}/mcb/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mcb_status: nextState }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.telemetry) {
        updateElectricalUI(data.telemetry);
      }
      await loadHistoryForRange(state.range);
    } catch (err) {
      console.error("MCB toggle error:", err.message);
      alert("Gagal mengubah status MCB. Pastikan backend Django berjalan.");
    } finally {
      mcbToggleBtn.disabled = false;
    }
  });

  rangeButtons.forEach((btn) => {
    btn.addEventListener("click", async () => {
      rangeButtons.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.range = btn.dataset.range;
      await loadHistoryForRange(state.range);
    });
  });

  pauseBtn.addEventListener("click", () => {
    state.paused = !state.paused;
    pauseBtn.textContent = state.paused ? "Resume" : "Pause";
    pauseBtn.classList.toggle("active", state.paused);
  });

  exportBtn.addEventListener("click", exportCsv);
  document.getElementById("refresh-status-btn").addEventListener("click", fetchStatusHistory);

  document.getElementById("mqtt-config-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById("mqtt-save-msg");
    msgEl.textContent = "Menyimpan & menghubungkan...";

    const payload = {
      host: document.getElementById("mqtt-host").value.trim(),
      port: parseInt(document.getElementById("mqtt-port").value, 10),
      username: document.getElementById("mqtt-username").value.trim(),
      password: document.getElementById("mqtt-password").value,
      topic: document.getElementById("mqtt-topic").value.trim(),
      enabled: document.getElementById("mqtt-enabled").checked,
    };

    try {
      const apiRes = await fetch("/api/mqtt-config/", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!apiRes.ok) throw new Error("Gagal menyimpan ke backend");

      await fetch("/mqtt/reconnect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      document.getElementById("sys-active-topic").textContent = payload.topic;
      msgEl.textContent = "Tersimpan & sedang menghubungkan ke broker.";
    } catch (err) {
      msgEl.textContent = `Error: ${err.message}`;
    }
  });

  document.getElementById("device-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msgEl = document.getElementById("device-save-msg");
    const motorId = document.getElementById("device-motor-id").value.trim();
    const name = document.getElementById("device-name").value.trim();
    const location = document.getElementById("device-location").value.trim();

    msgEl.textContent = "Menyimpan...";
    try {
      const res = await fetch(`/api/motors/${encodeURIComponent(motorId)}/update/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, location }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      state.motorId = motorId;
      await fetchMotors();
      await fetchThresholdsAndLatest();
      await loadHistoryForRange(state.range);
      msgEl.textContent = "Nama device berhasil disimpan.";
    } catch (err) {
      msgEl.textContent = `Error: ${err.message}`;
    }
  });

  themeToggle.addEventListener("click", () => {
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    const nextDark = !isDark;
    document.documentElement.setAttribute("data-theme", nextDark ? "dark" : "light");
    themeToggle.textContent = nextDark ? "Mode Terang" : "Mode Gelap";
    state.motor3d.setTheme(nextDark);
  });
}

init();
