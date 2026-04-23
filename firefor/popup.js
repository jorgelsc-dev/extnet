const ext = globalThis.browser ?? globalThis.chrome;

const statusText = document.getElementById("statusText");
const latencyText = document.getElementById("latencyText");
const checkedAt = document.getElementById("checkedAt");
const dataSaverToggle = document.getElementById("dataSaverToggle");
const extensionEnabled = document.getElementById("extensionEnabled");
const siteAllowed = document.getElementById("siteAllowed");
const recheckBtn = document.getElementById("recheckBtn");
const pageStatus = document.getElementById("pageStatus");
const pageHost = document.getElementById("pageHost");
const pageRequests = document.getElementById("pageRequests");
const pageErrors = document.getElementById("pageErrors");
const pageSuccess = document.getElementById("pageSuccess");
const pageLast = document.getElementById("pageLast");
const pageNote = document.getElementById("pageNote");

const tabs = document.querySelectorAll(".tab");
const panelPendientes = document.getElementById("panel-pendientes");
const panelTerminadas = document.getElementById("panel-terminadas");
const panelErrores = document.getElementById("panel-errores");

const searchInput = document.getElementById("searchInput");
const searchInputTerminadas = document.getElementById("searchInputTerminadas");
const statusFilter = document.getElementById("statusFilter");
const searchInputErrores = document.getElementById("searchInputErrores");
const refreshBtn = document.getElementById("refreshBtn");
const clearBtn = document.getElementById("clearBtn");
const refreshBtnTerminadas = document.getElementById("refreshBtnTerminadas");
const clearBtnTerminadas = document.getElementById("clearBtnTerminadas");
const refreshBtnErrores = document.getElementById("refreshBtnErrores");
const clearBtnErrores = document.getElementById("clearBtnErrores");
const pendingList = document.getElementById("pendingList");
const terminadasList = document.getElementById("terminadasList");
const erroresList = document.getElementById("erroresList");

const cacheEnabled = document.getElementById("cacheEnabled");
const contentTypesContainer = document.querySelector(".content-types");

const CONTENT_TYPE_OPTIONS = ["text/html", "text/css", "application/javascript", "image/*", "application/json", "font/*"];

const state = {
  pendingLogs: [],
  httpLogs: [],
  errorLogs: [],
  retrySettings: { enabled: false, maxRetries: 5, baseDelayMs: 800 },
  cacheSettings: {
    enabled: false,
    contentTypes: ["text/html", "text/css", "application/javascript"],
    exclusions: ["/api/"],
    excludeHosts: [],
    excludeQueryKeys: [],
    onlySuccess: false,
    cacheAll: true
  },
  cacheEntries: [],
  extensionEnabled: true,
  connectivity: { status: "unknown", latencyMs: null, checkedAt: null }
};

let activeTabId = null;
let activeHost = "";

function formatStatus(status) {
  if (status === "good") return "Conexión estable";
  if (status === "poor") return "Conexión lenta";
  if (status === "offline") return "Sin conexión";
  return "Sin datos";
}

function formatLatency(latencyMs) {
  if (latencyMs === null || latencyMs === undefined) return "--";
  return `${latencyMs} ms`;
}

function formatCheckedAt(value) {
  if (!value) return "Última revisión: --";
  const date = new Date(value);
  return `Última revisión: ${date.toLocaleString("es-ES")}`;
}

function renderConnectivity(stateValue) {
  statusText.textContent = formatStatus(stateValue.connectivity.status);
  latencyText.textContent = formatLatency(stateValue.connectivity.latencyMs);
  checkedAt.textContent = formatCheckedAt(stateValue.connectivity.checkedAt);
  dataSaverToggle.checked = stateValue.dataSaverEnabled;
}

function formatRetry(retry) {
  if (!retry || !retry.status) return "";
  const max = retry.maxRetries ?? 0;
  const attempt = retry.attempt ?? 0;
  if (retry.status === "retrying") return `Reintentando ${attempt}/${max}`;
  if (retry.status === "queued") return `En cola 0/${max}`;
  if (retry.status === "recovered") {
    const code = retry.httpStatus ? `HTTP ${retry.httpStatus}` : "HTTP";
    return `Recuperado ${code}`;
  }
  if (retry.status === "gave_up") return `Agotado ${attempt}/${max}`;
  if (retry.status === "skipped") return "Sin reintento";
  return "";
}

function statusBucket(code) {
  if (!code) return "error";
  if (code >= 200 && code < 300) return "2xx";
  if (code >= 300 && code < 400) return "3xx";
  if (code >= 400 && code < 500) return "4xx";
  if (code >= 500) return "5xx";
  return "error";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;");
}

function formatShortDate(value) {
  if (!value) return "--";
  const date = new Date(value);
  return date.toLocaleTimeString("es-ES");
}

function setPageStatus(text, variant = "light") {
  pageStatus.textContent = text;
  pageStatus.classList.remove("light", "warn", "danger");
  pageStatus.classList.add(variant);
}

function renderPageMetrics(metrics) {
  if (!metrics?.ok) {
    setPageStatus("Sin datos", "warn");
    pageHost.textContent = "--";
    pageRequests.textContent = "--";
    pageErrors.textContent = "--";
    pageSuccess.textContent = "--";
    pageLast.textContent = "--";
    pageNote.textContent = "No fue posible obtener métricas de esta página.";
    return;
  }

  const permission = metrics.permission || "unknown";
  if (permission === "allowed") {
    setPageStatus("Permitido", "light");
  } else if (permission === "denied") {
    setPageStatus("No permitido", "danger");
  } else {
    setPageStatus("Sin decisión", "warn");
  }

  const counts = metrics.counts || {};
  const total = counts.total ?? 0;
  const ok = (counts.code2xx ?? 0) + (counts.code3xx ?? 0);
  const successPct = total > 0 ? Math.round((ok / total) * 100) : 0;
  const httpErrors = (counts.code4xx ?? 0) + (counts.code5xx ?? 0);
  const netErrors = counts.errors ?? 0;

  pageHost.textContent = metrics.host || "--";
  pageRequests.textContent = total ? String(total) : "--";
  pageErrors.textContent = total ? `${netErrors} red • ${httpErrors} HTTP` : "--";
  pageSuccess.textContent = total ? `${successPct}%` : "--";
  pageLast.textContent = metrics.lastActivity
    ? formatShortDate(metrics.lastActivity)
    : "--";

  if (permission === "denied") {
    pageNote.textContent = "La extensión está desactivada para este sitio.";
  } else if (permission === "unknown") {
    pageNote.textContent = "Permite la extensión en este sitio para ver métricas completas.";
  } else if (!total) {
    pageNote.textContent = "Aún no hay suficiente tráfico registrado en esta pestaña.";
  } else {
    pageNote.textContent = "";
  }
}

async function ensureActiveTab() {
  if (Number.isFinite(activeTabId)) return activeTabId;
  const tabsList = await ext.tabs.query({ active: true, currentWindow: true });
  const tab = tabsList?.[0];
  activeTabId = Number.isFinite(tab?.id) ? tab.id : null;
  try {
    activeHost = tab?.url ? new URL(tab.url).hostname : "";
  } catch (error) {
    activeHost = "";
  }
  return activeTabId;
}

async function sendMessage(message, withTab = false) {
  if (withTab) {
    const tabId = await ensureActiveTab();
    if (Number.isFinite(tabId)) message.tabId = tabId;
  }
  return ext.runtime.sendMessage(message);
}

async function refreshConnectivity() {
  const response = await sendMessage({ type: "get_status" });
  if (response?.connectivity) {
    renderConnectivity(response);
  }
}

async function refreshPageMetrics() {
  try {
    const tabId = await ensureActiveTab();
    if (!Number.isFinite(tabId)) {
      renderPageMetrics({ ok: false });
      return;
    }
    const metrics = await sendMessage({ type: "get_page_metrics" }, true);
    renderPageMetrics(metrics);
  } catch (error) {
    renderPageMetrics({ ok: false });
  }
}

async function refreshSitePermission() {
  await ensureActiveTab();
  if (!activeHost) {
    siteAllowed.disabled = true;
    siteAllowed.checked = false;
    return;
  }

  const response = await sendMessage({ type: "get_site_permission", host: activeHost });
  const status = response?.status || "unknown";
  siteAllowed.disabled = false;
  siteAllowed.dataset.status = status;
  siteAllowed.checked = status === "allowed";
}

function renderTerminadas() {
  const query = searchInputTerminadas.value.toLowerCase();
  const statusFilterValue = statusFilter.value;

  const httpItems = state.httpLogs.filter((item) => {
    const matchesQuery = item.url.toLowerCase().includes(query);
    const bucket = statusBucket(item.statusCode);
    const matchesStatus = statusFilterValue === "all" || bucket === statusFilterValue;
    return matchesQuery && matchesStatus;
  });

  const header = `
    <div class="network-table">
      <div class="header">
        <div>Name</div>
        <div>Status</div>
        <div>Type</div>
        <div>Size</div>
        <div>Time</div>
      </div>
  `;

  const rows = httpItems
    .slice(-120)
    .reverse()
    .map((item) => {
      const bucket = statusBucket(item.statusCode);
      const statusClass = bucket === "2xx" ? "success" : bucket === "3xx" ? "redirect" : bucket === "4xx" ? "client-error" : bucket === "5xx" ? "server-error" : "error";
      const safeUrl = escapeHtml(item.url);
      const urlObj = new URL(item.url);
      const name = urlObj.pathname.split('/').pop() || urlObj.hostname;
      const type = item.type || "unknown";
      const size = item.responseSize ? `${(item.responseSize / 1024).toFixed(1)} KB` : "--";
      const time = formatShortDate(item.timeStamp);
      return `
        <div class="row">
          <div class="name" title="${safeUrl}">${escapeHtml(name)}</div>
          <div class="status ${statusClass}">${item.statusCode}</div>
          <div class="type">${escapeHtml(type)}</div>
          <div class="size">${size}</div>
          <div class="time">${time}</div>
        </div>
      `;
    })
    .join("");

  terminadasList.innerHTML = header + rows + '</div>' || '<div class="empty">Sin respuestas HTTP.</div>';
}

function renderPendientes() {
  const query = searchInput.value.toLowerCase();

  const items = state.pendingLogs.filter((item) =>
    item.url.toLowerCase().includes(query)
  );

  const header = `
    <div class="network-table">
      <div class="header">
        <div>Name</div>
        <div>Status</div>
        <div>Type</div>
        <div>Size</div>
        <div>Time</div>
      </div>
  `;

  const rows = items
    .slice(-120)
    .reverse()
    .map((item) => {
      const safeUrl = escapeHtml(item.url);
      const urlObj = new URL(item.url);
      const name = urlObj.pathname.split('/').pop() || urlObj.hostname;
      const type = item.type || "unknown";
      const time = formatShortDate(item.timeStamp);
      return `
        <div class="row">
          <div class="name" title="${safeUrl}">${escapeHtml(name)}</div>
          <div class="status pending">Pending</div>
          <div class="type">${escapeHtml(type)}</div>
          <div class="size">--</div>
          <div class="time">${time}</div>
        </div>
      `;
    })
    .join("");

  pendingList.innerHTML = header + rows + '</div>' || '<div class="empty">Sin requests pendientes.</div>';
}

function renderErrores() {
  const query = searchInputErrores.value.toLowerCase();

  const items = state.errorLogs.filter((item) =>
    item.url.toLowerCase().includes(query)
  );

  const header = `
    <div class="network-table">
      <div class="header">
        <div>Name</div>
        <div>Status</div>
        <div>Type</div>
        <div>Size</div>
        <div>Time</div>
      </div>
  `;

  const rows = items
    .slice(-120)
    .reverse()
    .map((item) => {
      const safeUrl = escapeHtml(item.url);
      const urlObj = new URL(item.url);
      const name = urlObj.pathname.split('/').pop() || urlObj.hostname;
      const type = item.type || "unknown";
      const time = formatShortDate(item.timeStamp);
      return `
        <div class="row">
          <div class="name" title="${safeUrl}">${escapeHtml(name)}</div>
          <div class="status error">Error</div>
          <div class="type">${escapeHtml(type)}</div>
          <div class="size">--</div>
          <div class="time">${time}</div>
        </div>
      `;
    })
    .join("");

  erroresList.innerHTML = header + rows + '</div>' || '<div class="empty">Sin errores de red.</div>';
}

function renderRetrySettings() {
  retryEnabled.checked = state.retrySettings.enabled;
  const currentValue = state.retrySettings.maxRetries ?? 5;
  const current = String(Math.min(6, Math.max(1, currentValue)));
  const options = [1, 2, 3, 4, 5, 6]
    .map((value) => `<option value="${value}">${value} reintentos</option>`)
    .join("");
  retryCount.innerHTML = options;
  retryCount.value = current;
}

function renderExtensionEnabled() {
  extensionEnabled.checked = state.extensionEnabled;
}

function renderCache() {
  cacheEnabled.checked = state.cacheSettings.enabled;
  const selected = state.cacheSettings.contentTypes;

  contentTypesContainer.innerHTML = CONTENT_TYPE_OPTIONS
    .map(
      (type) => `
        <label>
          <input type="checkbox" data-type="${type}" ${selected.includes(type) ? "checked" : ""} />
          ${type}
        </label>
      `
    )
    .join("");

  contentTypesContainer.querySelectorAll("input[data-type]").forEach((input) => {
    input.addEventListener("change", () => {
      const updated = Array.from(contentTypesContainer.querySelectorAll("input[data-type]"))
        .filter((node) => node.checked)
        .map((node) => node.dataset.type);
      updateCacheSettings({ contentTypes: updated });
    });
  });
}

async function refreshLogs() {
  const response = await sendMessage({ type: "get_logs" }, true);
  if (response?.ok) {
    state.pendingLogs = response.pendingLogs || [];
    state.httpLogs = response.httpLogs || [];
    state.errorLogs = response.errorLogs || [];
    state.retrySettings = response.retrySettings || state.retrySettings;
    state.extensionEnabled =
      typeof response.extensionEnabled === "boolean"
        ? response.extensionEnabled
        : state.extensionEnabled;
    renderPendientes();
    renderTerminadas();
    renderErrores();
    renderRetrySettings();
    renderExtensionEnabled();
  }
}

async function refreshCacheState() {
  const response = await sendMessage({ type: "get_cache_state" }, true);
  if (response?.ok) {
    state.cacheSettings = response.cacheSettings || state.cacheSettings;
    state.extensionEnabled =
      typeof response.extensionEnabled === "boolean"
        ? response.extensionEnabled
        : state.extensionEnabled;
    renderCache();
    renderExtensionEnabled();
  }
}

async function updateCacheSettings(partial) {
  const settings = {
    ...state.cacheSettings,
    ...partial
  };
  state.cacheSettings = settings;
  await sendMessage({ type: "set_cache_settings", settings });
  await refreshCacheState();
}

async function updateExtensionEnabled(enabled) {
  state.extensionEnabled = enabled;
  renderExtensionEnabled();
  await sendMessage({ type: "set_extension_enabled", enabled });
  await refreshAll();
}

async function updateRetrySettings(partial) {
  if (partial.maxRetries !== undefined) {
    partial.maxRetries = Math.min(6, Math.max(1, partial.maxRetries));
  }
  const settings = {
    ...state.retrySettings,
    ...partial
  };
  state.retrySettings = settings;
  await sendMessage({ type: "set_retry_settings", settings });
  renderRetrySettings();
}

async function refreshAll() {
  await ensureActiveTab();
  await Promise.all([
    refreshConnectivity(),
    refreshSitePermission(),
    refreshPageMetrics(),
    refreshLogs(),
    refreshCacheState()
  ]);
}
recheckBtn.addEventListener("click", async () => {
  recheckBtn.disabled = true;
  recheckBtn.textContent = "Revisando...";

  try {
    const response = await sendMessage({ type: "recheck" });
    if (response?.connectivity) {
      await refreshConnectivity();
    }
  } finally {
    recheckBtn.disabled = false;
    recheckBtn.textContent = "Revisar ahora";
  }
});

dataSaverToggle.addEventListener("change", async (event) => {
  await sendMessage({
    type: "toggle_data_saver",
    enabled: event.target.checked
  });
});

extensionEnabled.addEventListener("change", (event) => {
  updateExtensionEnabled(event.target.checked);
});

siteAllowed.addEventListener("change", async (event) => {
  const status = siteAllowed.dataset.status || "unknown";
  if (!activeHost) return;
  const enabled = event.target.checked;
  if (status === "unknown" && !enabled) return;
  await sendMessage({
    type: "set_site_permission",
    host: activeHost,
    enabled
  });
  await refreshSitePermission();
  await refreshAll();
});

searchInput.addEventListener("input", renderPendientes);
searchInputTerminadas.addEventListener("input", renderTerminadas);
statusFilter.addEventListener("change", renderTerminadas);
searchInputErrores.addEventListener("input", renderErrores);
refreshBtn.addEventListener("click", refreshLogs);
clearBtn.addEventListener("click", async () => {
  await sendMessage({ type: "clear_logs" }, true);
  state.pendingLogs = [];
  state.httpLogs = [];
  state.errorLogs = [];
  renderPendientes();
  renderTerminadas();
  renderErrores();
});
refreshBtnTerminadas.addEventListener("click", refreshLogs);
clearBtnTerminadas.addEventListener("click", async () => {
  await sendMessage({ type: "clear_logs" }, true);
  state.httpLogs = [];
  renderTerminadas();
});
refreshBtnErrores.addEventListener("click", refreshLogs);
clearBtnErrores.addEventListener("click", async () => {
  await sendMessage({ type: "clear_logs" }, true);
  state.errorLogs = [];
  renderErrores();
});

retryEnabled.addEventListener("change", (event) => {
  updateRetrySettings({ enabled: event.target.checked });
});
retryCount.addEventListener("change", (event) => {
  updateRetrySettings({ maxRetries: Number(event.target.value) });
});

reloadPage.addEventListener("click", async () => {
  await sendMessage({ type: "reload_tab" }, true);
});

hardReload.addEventListener("click", async () => {
  await sendMessage({ type: "reload_tab", bypassCache: true }, true);
});

cacheEnabled.addEventListener("change", (event) => {
  updateCacheSettings({ enabled: event.target.checked });
});

refreshAll();
