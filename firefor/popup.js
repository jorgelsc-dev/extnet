const ext = globalThis.browser ?? globalThis.chrome;

const POPUP_WIDTH_PX = 780;
const POPUP_HEIGHT_PX = 540;
const REALTIME_INTERVAL_MS = 1200;

function enforcePopupWindowSize() {
  const width = `${POPUP_WIDTH_PX}px`;
  const height = `${POPUP_HEIGHT_PX}px`;

  document.documentElement.style.width = width;
  document.documentElement.style.minWidth = width;
  document.documentElement.style.maxWidth = width;

  document.body.style.width = width;
  document.body.style.minWidth = width;
  document.body.style.maxWidth = width;
  document.body.style.minHeight = height;
  document.body.style.maxHeight = height;
  document.body.style.overflowX = "hidden";
  document.body.style.overflowY = "hidden";
}

enforcePopupWindowSize();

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
const successProgress = document.getElementById("successProgress");
const successProgressText = document.getElementById("successProgressText");
const errorProgress = document.getElementById("errorProgress");
const errorProgressText = document.getElementById("errorProgressText");

const searchInput = document.getElementById("searchInput");
const searchInputTerminadas = document.getElementById("searchInputTerminadas");
const statusFilter = document.getElementById("statusFilter");
const searchInputErrores = document.getElementById("searchInputErrores");
const searchInputCacheadas = document.getElementById("searchInputCacheadas");
const cacheTypeFilter = document.getElementById("cacheTypeFilter");

const clearBtn = document.getElementById("clearBtn");
const clearBtnTerminadas = document.getElementById("clearBtnTerminadas");
const clearBtnErrores = document.getElementById("clearBtnErrores");
const clearCacheBtn = document.getElementById("clearCacheBtn");

const pendingList = document.getElementById("pendingList");
const terminadasList = document.getElementById("terminadasList");
const erroresList = document.getElementById("erroresList");
const cacheadasList = document.getElementById("cacheadasList");

const retryEnabled = document.getElementById("retryEnabled");
const retryCount = document.getElementById("retryCount");
const retryCountValue = document.getElementById("retryCountValue");
const retryProgress = document.getElementById("retryProgress");
const reloadPage = document.getElementById("reloadPage");
const hardReload = document.getElementById("hardReload");
const liveStatus = document.getElementById("liveStatus");

const cacheEnabled = document.getElementById("cacheEnabled");
const contentTypesContainer = document.querySelector(".content-types");

const CONTENT_TYPE_OPTIONS = [
  "text/html",
  "text/css",
  "application/javascript",
  "image/*",
  "application/json",
  "font/*"
];

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "svg", "webp", "gif", "ico"]);
const FONT_EXTENSIONS = new Set(["woff", "woff2", "ttf", "otf", "eot"]);

const state = {
  pendingLogs: [],
  httpLogs: [],
  errorLogs: [],
  cacheEntries: [],
  retrySettings: { enabled: false, maxRetries: 0, baseDelayMs: 800 },
  cacheSettings: {
    enabled: false,
    contentTypes: ["text/html", "text/css", "application/javascript"],
    exclusions: ["/api/"],
    excludeHosts: [],
    excludeQueryKeys: [],
    onlySuccess: true,
    cacheAll: false
  },
  extensionEnabled: true,
  connectivity: { status: "unknown", latencyMs: null, checkedAt: null }
};

let activeTabId = null;
let activeHost = "";
let realtimeTimer = null;
let realtimeInFlight = false;
let realtimeTick = 0;

function safeText(value) {
  return typeof value === "string" ? value : "";
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function parseUrl(url) {
  try {
    return new URL(url);
  } catch (error) {
    return null;
  }
}

function formatStatus(status) {
  if (status === "good") return "Proxy estable";
  if (status === "poor") return "Proxy lento";
  if (status === "offline") return "Sin conexión";
  if (status === "disabled") return "Proxy apagado";
  return "Sin datos";
}

function formatLatency(latencyMs) {
  if (!Number.isFinite(latencyMs)) return "--";
  return `${latencyMs} ms`;
}

function formatCheckedAt(value) {
  if (!value) return "Última revisión: --";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Última revisión: --";
  return `Última revisión: ${date.toLocaleString("es-ES")}`;
}

function formatShortDate(value) {
  if (value === null || value === undefined || value === "") return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleTimeString("es-ES");
}

function formatBytes(size) {
  if (!Number.isFinite(size) || size <= 0) return "--";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function formatRetry(retry) {
  if (!retry || !retry.status) return "";
  const max = retry.maxRetries ?? 0;
  const attempt = retry.attempt ?? 0;

  if (retry.status === "retrying") return `retry ${attempt}/${max}`;
  if (retry.status === "queued") return `cola 0/${max}`;
  if (retry.status === "recovered") {
    const code = retry.httpStatus ? `HTTP ${retry.httpStatus}` : "HTTP";
    return `ok ${code}`;
  }
  if (retry.status === "gave_up") return `agotado ${attempt}/${max}`;
  if (retry.status === "skipped") return "sin retry";
  return "";
}

function statusBucket(code) {
  if (!Number.isFinite(code)) return "error";
  if (code >= 200 && code < 300) return "2xx";
  if (code >= 300 && code < 400) return "3xx";
  if (code >= 400 && code < 500) return "4xx";
  if (code >= 500) return "5xx";
  return "error";
}

function statusClass(bucket) {
  if (bucket === "2xx") return "success";
  if (bucket === "3xx") return "redirect";
  if (bucket === "4xx") return "client-error";
  if (bucket === "5xx") return "server-error";
  return "error";
}

function classifyCacheType(ext, mime) {
  const normalizedExt = safeText(ext).toLowerCase();
  const normalizedMime = safeText(mime).toLowerCase();

  if (normalizedExt === "html" || normalizedMime.includes("text/html")) return "html";
  if (normalizedExt === "css" || normalizedMime.includes("text/css")) return "css";
  if (normalizedExt === "js" || normalizedMime.includes("javascript")) return "js";
  if (normalizedExt === "json" || normalizedMime.includes("json")) return "json";
  if (IMAGE_EXTENSIONS.has(normalizedExt) || normalizedMime.startsWith("image/")) return "img";
  if (FONT_EXTENSIONS.has(normalizedExt) || normalizedMime.startsWith("font/")) return "font";
  return "other";
}

function cacheTypeLabel(type) {
  if (type === "html") return "HTML";
  if (type === "css") return "CSS";
  if (type === "js") return "JS";
  if (type === "json") return "JSON";
  if (type === "img") return "IMG";
  if (type === "font") return "FONT";
  return "OTHER";
}

function getRequestDescriptor(url) {
  const rawUrl = safeText(url);
  const parsed = parseUrl(rawUrl);

  if (!parsed) {
    const fallback = rawUrl || "--";
    return {
      title: fallback,
      subtitle: fallback,
      fullUrl: fallback
    };
  }

  const pathname = parsed.pathname || "/";
  const pathParts = pathname.split("/").filter(Boolean);
  const baseName = pathParts[pathParts.length - 1] || parsed.hostname;
  const withQuery = `${parsed.pathname}${parsed.search}` || "/";

  return {
    title: baseName || parsed.hostname,
    subtitle: `${parsed.hostname}${withQuery}`,
    fullUrl: rawUrl
  };
}

function buildTags(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return "";
  const chips = tags
    .filter((tag) => tag?.label)
    .map((tag) => {
      const variant = tag.variant || "neutral";
      return `<span class="tag tag-${escapeHtml(variant)}">${escapeHtml(tag.label)}</span>`;
    })
    .join("");

  return chips ? `<div class="network-tags">${chips}</div>` : "";
}

function buildNameCell(url, details = "", tags = []) {
  const request = getRequestDescriptor(url);
  const subtitle = details ? `${request.subtitle} • ${details}` : request.subtitle;

  return `
    <div class="network-name" title="${escapeHtml(request.fullUrl)}">
      <span class="network-main">${escapeHtml(request.title)}</span>
      <span class="network-sub">${escapeHtml(subtitle)}</span>
      ${buildTags(tags)}
    </div>
  `;
}

function renderNetworkTable(container, rowsMarkup, emptyText) {
  const body = rowsMarkup || `<div class="network-empty">${escapeHtml(emptyText)}</div>`;
  container.innerHTML = `
    <div class="network-table">
      <div class="network-head">
        <div>Name</div>
        <div>Status</div>
        <div>Method</div>
        <div>Type</div>
        <div>Size</div>
        <div>Time</div>
      </div>
      <div class="network-body">${body}</div>
    </div>
  `;
}

function setPageStatus(text, variant = "light") {
  pageStatus.textContent = text;
  pageStatus.classList.remove("light", "warn", "danger");
  pageStatus.classList.add(variant);
}

function renderConnectivity(payload) {
  const connectivity = payload?.connectivity || state.connectivity;
  state.connectivity = connectivity;

  statusText.textContent = formatStatus(connectivity.status);
  latencyText.textContent = formatLatency(connectivity.latencyMs);
  checkedAt.textContent = formatCheckedAt(connectivity.checkedAt);
  dataSaverToggle.checked = Boolean(payload?.dataSaverEnabled);
}

function renderPageMetrics(metrics) {
  if (!metrics?.ok) {
    setPageStatus("Sin datos", "warn");
    pageHost.textContent = "--";
    pageRequests.textContent = "--";
    pageErrors.textContent = "--";
    pageSuccess.textContent = "--";
    pageLast.textContent = "--";
    pageNote.textContent = "No fue posible obtener métricas.";
    successProgress.value = 0;
    errorProgress.value = 0;
    successProgressText.textContent = "0%";
    errorProgressText.textContent = "0%";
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
  const errorPct = total > 0 ? Math.round(((httpErrors + netErrors) / total) * 100) : 0;

  pageHost.textContent = metrics.host || "--";
  pageRequests.textContent = total ? String(total) : "--";
  pageErrors.textContent = total ? `${netErrors} red • ${httpErrors} HTTP` : "--";
  pageSuccess.textContent = total ? `${successPct}%` : "--";
  pageLast.textContent = metrics.lastActivity ? formatShortDate(metrics.lastActivity) : "--";
  successProgress.value = Math.max(0, Math.min(100, successPct));
  errorProgress.value = Math.max(0, Math.min(100, errorPct));
  successProgressText.textContent = `${successPct}%`;
  errorProgressText.textContent = `${errorPct}%`;

  if (permission === "denied") {
    pageNote.textContent = "Este dominio está desactivado.";
  } else if (permission === "unknown") {
    pageNote.textContent = "Activa permiso para este sitio.";
  } else if (!total) {
    pageNote.textContent = "Aún no hay tráfico suficiente.";
  } else {
    pageNote.textContent = "";
  }
}

function renderPendientes() {
  const query = safeText(searchInput.value).toLowerCase();

  const rows = state.pendingLogs
    .filter((item) => safeText(item.url).toLowerCase().includes(query))
    .slice(-200)
    .reverse()
    .map((item) => {
      const method = safeText(item.method).toUpperCase() || "GET";
      const type = safeText(item.type) || "--";
      const time = formatShortDate(item.timeStamp);

      return `
        <div class="network-row">
          ${buildNameCell(item.url, "request abierta", [
            { label: "PENDING", variant: "warn" },
            { label: type.toUpperCase(), variant: "neutral" }
          ])}
          <span class="network-status pending">WAIT</span>
          <span class="network-method">${escapeHtml(method)}</span>
          <span class="network-type">${escapeHtml(type)}</span>
          <span class="network-size">--</span>
          <span class="network-time">${escapeHtml(time)}</span>
        </div>
      `;
    })
    .join("");

  renderNetworkTable(pendingList, rows, "Sin requests pendientes.");
}

function renderTerminadas() {
  const query = safeText(searchInputTerminadas.value).toLowerCase();
  const currentStatusFilter = statusFilter.value;

  const rows = state.httpLogs
    .filter((item) => {
      const url = safeText(item.url);
      const matchesQuery = url.toLowerCase().includes(query);
      const bucket = statusBucket(Number(item.statusCode));
      const matchesStatus = currentStatusFilter === "all" || bucket === currentStatusFilter;
      return matchesQuery && matchesStatus;
    })
    .slice(-260)
    .reverse()
    .map((item) => {
      const code = Number(item.statusCode);
      const bucket = statusBucket(code);
      const bucketClass = statusClass(bucket);
      const method = safeText(item.method).toUpperCase() || "GET";
      const type = safeText(item.type) || "--";
      const mime = safeText(item.mime);
      const size = formatBytes(Number(item.contentLength ?? item.responseSize));
      const time = formatShortDate(item.timeStamp);

      return `
        <div class="network-row">
          ${buildNameCell(item.url, mime || "respuesta", [
            { label: bucket.toUpperCase(), variant: bucket === "2xx" ? "success" : bucket === "3xx" ? "neutral" : "warn" },
            { label: type.toUpperCase(), variant: "neutral" }
          ])}
          <span class="network-status ${bucketClass}">${escapeHtml(Number.isFinite(code) ? String(code) : "--")}</span>
          <span class="network-method">${escapeHtml(method)}</span>
          <span class="network-type">${escapeHtml(type)}</span>
          <span class="network-size">${escapeHtml(size)}</span>
          <span class="network-time">${escapeHtml(time)}</span>
        </div>
      `;
    })
    .join("");

  renderNetworkTable(terminadasList, rows, "Sin respuestas HTTP para los filtros actuales.");
}

function renderTerminadasSafe() {
  if (typeof renderTerminadas === "function") {
    renderTerminadas();
    return;
  }

  console.warn("renderTerminadas no está disponible");
  renderNetworkTable(
    terminadasList,
    "",
    "Vista Terminadas no disponible. Recarga la extensión."
  );
}

function renderErrores() {
  const query = safeText(searchInputErrores.value).toLowerCase();

  const rows = state.errorLogs
    .filter((item) => safeText(item.url).toLowerCase().includes(query))
    .slice(-200)
    .reverse()
    .map((item) => {
      const method = safeText(item.method).toUpperCase() || "GET";
      const type = safeText(item.type) || "--";
      const time = formatShortDate(item.timeStamp);
      const retryText = formatRetry(item.retry);
      const errorText = safeText(item.error) || "Error de red";
      const details = retryText ? `${errorText} • ${retryText}` : errorText;

      return `
        <div class="network-row">
          ${buildNameCell(item.url, details, [
            { label: "ERROR", variant: "error" },
            retryText ? { label: retryText.toUpperCase(), variant: "warn" } : null
          ].filter(Boolean))}
          <span class="network-status error">ERR</span>
          <span class="network-method">${escapeHtml(method)}</span>
          <span class="network-type">${escapeHtml(type)}</span>
          <span class="network-size">--</span>
          <span class="network-time">${escapeHtml(time)}</span>
        </div>
      `;
    })
    .join("");

  renderNetworkTable(erroresList, rows, "Sin errores de red.");
}

function renderCacheadas() {
  const query = safeText(searchInputCacheadas.value).toLowerCase();
  const typeFilter = cacheTypeFilter.value;

  const rows = state.cacheEntries
    .filter((entry) => {
      const url = safeText(entry.url);
      if (!url.toLowerCase().includes(query)) return false;

      const cacheType = classifyCacheType(entry.ext, entry.mime);
      return typeFilter === "all" || cacheType === typeFilter;
    })
    .slice(0, 260)
    .map((entry) => {
      const code = Number(entry.status);
      const hasCode = Number.isFinite(code);
      const bucket = statusBucket(code);
      const cacheType = classifyCacheType(entry.ext, entry.mime);
      const cacheLabel = cacheTypeLabel(cacheType);
      const mime = safeText(entry.mime);
      const hosts = Array.isArray(entry.hosts) ? entry.hosts.filter(Boolean) : [];
      const hostDetail = hosts.length ? `host: ${hosts.slice(0, 2).join(", ")}` : "cache local";

      const statusLabel = hasCode ? String(code) : "HIT";
      const statusClassName = hasCode ? statusClass(bucket) : "cached";

      return `
        <div class="network-row">
          ${buildNameCell(entry.url, hostDetail, [
            { label: "CACHE", variant: "cache" },
            { label: cacheLabel, variant: "success" },
            mime ? { label: mime, variant: "neutral" } : null
          ].filter(Boolean))}
          <span class="network-status ${statusClassName}">${escapeHtml(statusLabel)}</span>
          <span class="network-method">CACHE</span>
          <span class="network-type">${escapeHtml(cacheLabel)}</span>
          <span class="network-size">--</span>
          <span class="network-time">${escapeHtml(formatShortDate(entry.cachedAt))}</span>
        </div>
      `;
    })
    .join("");

  renderNetworkTable(cacheadasList, rows, "Sin recursos cacheados para el filtro actual.");
}

function renderRetrySettings() {
  const currentRetries = Number.isFinite(state.retrySettings.maxRetries)
    ? state.retrySettings.maxRetries
    : 0;

  retryEnabled.checked = Boolean(state.retrySettings.enabled);
  const safeValue = Math.max(0, Math.min(100, currentRetries));
  retryCount.value = String(safeValue);
  retryCountValue.textContent = String(safeValue);
  retryProgress.value = safeValue;
}

function renderExtensionEnabled() {
  extensionEnabled.checked = Boolean(state.extensionEnabled);
}

function renderCache() {
  cacheEnabled.checked = Boolean(state.cacheSettings.enabled);

  const selectedTypes = Array.isArray(state.cacheSettings.contentTypes)
    ? state.cacheSettings.contentTypes
    : [];

  contentTypesContainer.innerHTML = CONTENT_TYPE_OPTIONS
    .map(
      (type) => `
        <label>
          <input type="checkbox" data-type="${type}" ${selectedTypes.includes(type) ? "checked" : ""} />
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
      void updateCacheSettings({ contentTypes: updated });
    });
  });
}

function setLiveBadge(active) {
  liveStatus.style.opacity = active ? "1" : "0.62";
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
  try {
    if (withTab) {
      const tabId = await ensureActiveTab();
      if (Number.isFinite(tabId)) message.tabId = tabId;
    }
    return await ext.runtime.sendMessage(message);
  } catch (error) {
    console.error("extnet popup message error", message?.type, error);
    return null;
  }
}

async function refreshConnectivity() {
  const response = await sendMessage({ type: "get_status" });
  if (response?.connectivity) renderConnectivity(response);
}

async function refreshPageMetrics() {
  const tabId = await ensureActiveTab();
  if (!Number.isFinite(tabId)) {
    renderPageMetrics({ ok: false });
    return;
  }

  const metrics = await sendMessage({ type: "get_page_metrics" }, true);
  renderPageMetrics(metrics);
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

async function refreshLogs() {
  const response = await sendMessage({ type: "get_logs" }, true);
  if (!response?.ok) return;

  state.pendingLogs = Array.isArray(response.pendingLogs) ? response.pendingLogs : [];
  state.httpLogs = Array.isArray(response.httpLogs) ? response.httpLogs : [];
  state.errorLogs = Array.isArray(response.errorLogs) ? response.errorLogs : [];
  state.retrySettings = response.retrySettings || state.retrySettings;

  if (typeof response.extensionEnabled === "boolean") {
    state.extensionEnabled = response.extensionEnabled;
  }

  renderPendientes();
  renderTerminadasSafe();
  renderErrores();
  renderRetrySettings();
  renderExtensionEnabled();
}

async function refreshCacheState() {
  const response = await sendMessage({ type: "get_cache_state" }, true);
  if (!response?.ok) return;

  state.cacheSettings = response.cacheSettings || state.cacheSettings;
  state.cacheEntries = Array.isArray(response.cacheEntries) ? response.cacheEntries : [];

  if (typeof response.extensionEnabled === "boolean") {
    state.extensionEnabled = response.extensionEnabled;
  }

  renderCache();
  renderCacheadas();
  renderExtensionEnabled();
}

async function updateCacheSettings(partial) {
  state.cacheSettings = {
    ...state.cacheSettings,
    ...partial
  };

  await sendMessage({ type: "set_cache_settings", settings: state.cacheSettings });
  await refreshCacheState();
}

async function updateExtensionEnabled(enabled) {
  state.extensionEnabled = Boolean(enabled);
  renderExtensionEnabled();

  await sendMessage({ type: "set_extension_enabled", enabled: Boolean(enabled) });
  await refreshAll();
}

async function updateRetrySettings(partial) {
  const next = { ...partial };
  if (next.maxRetries !== undefined) {
    next.maxRetries = Math.max(0, Math.min(100, Number(next.maxRetries) || 0));
  }

  state.retrySettings = {
    ...state.retrySettings,
    ...next
  };

  await sendMessage({ type: "set_retry_settings", settings: state.retrySettings });
  renderRetrySettings();
}

async function clearLogs() {
  await sendMessage({ type: "clear_logs" }, true);
  state.pendingLogs = [];
  state.httpLogs = [];
  state.errorLogs = [];
  renderPendientes();
  renderTerminadasSafe();
  renderErrores();
  await refreshPageMetrics();
}

async function clearCacheEntries() {
  await sendMessage({ type: "clear_cache" }, true);
  state.cacheEntries = [];
  renderCacheadas();
}

async function refreshRealtime(force = false) {
  if (realtimeInFlight && !force) return;
  realtimeInFlight = true;
  setLiveBadge(true);

  try {
    await Promise.all([
      refreshConnectivity(),
      refreshPageMetrics(),
      refreshLogs(),
      refreshCacheState()
    ]);

    if (realtimeTick % 5 === 0) {
      await refreshSitePermission();
    }

    realtimeTick += 1;
  } finally {
    realtimeInFlight = false;
    setLiveBadge(true);
  }
}

function startRealtime() {
  if (realtimeTimer) return;
  realtimeTimer = setInterval(() => {
    void refreshRealtime();
  }, REALTIME_INTERVAL_MS);
  setLiveBadge(true);
}

function stopRealtime() {
  if (!realtimeTimer) return;
  clearInterval(realtimeTimer);
  realtimeTimer = null;
  setLiveBadge(false);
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
  recheckBtn.textContent = "...";
  await sendMessage({ type: "recheck" });
  await refreshConnectivity();
  recheckBtn.disabled = false;
  recheckBtn.textContent = "Chequear";
});

dataSaverToggle.addEventListener("change", async (event) => {
  await sendMessage({ type: "toggle_data_saver", enabled: event.target.checked });
});

extensionEnabled.addEventListener("change", (event) => {
  void updateExtensionEnabled(event.target.checked);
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
searchInputTerminadas.addEventListener("input", () => {
  renderTerminadasSafe();
});
statusFilter.addEventListener("change", () => {
  renderTerminadasSafe();
});
searchInputErrores.addEventListener("input", renderErrores);
searchInputCacheadas.addEventListener("input", renderCacheadas);
cacheTypeFilter.addEventListener("change", renderCacheadas);

clearBtn.addEventListener("click", () => {
  void clearLogs();
});
clearBtnTerminadas.addEventListener("click", () => {
  void clearLogs();
});
clearBtnErrores.addEventListener("click", () => {
  void clearLogs();
});
clearCacheBtn.addEventListener("click", () => {
  void clearCacheEntries();
});

retryEnabled.addEventListener("change", (event) => {
  void updateRetrySettings({ enabled: event.target.checked });
});

retryCount.addEventListener("input", (event) => {
  const value = Math.max(0, Math.min(100, Number(event.target.value) || 0));
  retryCountValue.textContent = String(value);
  retryProgress.value = value;
});

retryCount.addEventListener("change", (event) => {
  void updateRetrySettings({ maxRetries: Number(event.target.value) });
});

reloadPage.addEventListener("click", async () => {
  await sendMessage({ type: "reload_tab" }, true);
});

hardReload.addEventListener("click", async () => {
  await sendMessage({ type: "reload_tab", bypassCache: true }, true);
});

cacheEnabled.addEventListener("change", (event) => {
  void updateCacheSettings({ enabled: event.target.checked });
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    stopRealtime();
    return;
  }
  startRealtime();
  void refreshRealtime(true);
});

window.addEventListener("beforeunload", () => {
  stopRealtime();
});

void refreshAll().then(() => {
  startRealtime();
});
