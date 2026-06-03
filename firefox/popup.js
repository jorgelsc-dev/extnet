const ext = globalThis.browser ?? globalThis.chrome;
const hasBrowserPromise = Boolean(globalThis.browser);
const SITE_SETTINGS_KEY = "extnet_site_settings";
const REFRESH_MS = 1000;

const siteName = document.getElementById("siteName");
const siteHint = document.getElementById("siteHint");
const siteEnabled = document.getElementById("siteEnabled");
const chart = document.getElementById("chart");
const totalCount = document.getElementById("totalCount");
const successCount = document.getElementById("successCount");
const pendingCount = document.getElementById("pendingCount");
const failCount = document.getElementById("failCount");

let activeTabId = null;
let activeHost = "";
let refreshTimer = null;

function tabsQuery(query) {
  if (hasBrowserPromise) return ext.tabs.query(query);
  return new Promise((resolve) => ext.tabs.query(query, resolve));
}

function runtimeSendMessage(message) {
  if (hasBrowserPromise) return ext.runtime.sendMessage(message);
  return new Promise((resolve) => ext.runtime.sendMessage(message, resolve));
}

function normalizeHost(value) {
  try {
    return String(value || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

function safeNumber(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function formatHost(host) {
  return host ? host : "Sin sitio activo";
}

async function ensureActiveTab() {
  const tabs = await tabsQuery({ active: true, currentWindow: true });
  const tab = tabs?.[0];
  activeTabId = Number.isFinite(tab?.id) ? tab.id : null;
  activeHost = normalizeHost(tab?.url || "");
}

function render(state) {
  const counts = state?.counts || { pending: 0, success: 0, fail: 0 };
  const success = safeNumber(counts.success);
  const pending = safeNumber(counts.pending);
  const fail = safeNumber(counts.fail);
  const total = success + pending + fail;

  siteName.textContent = formatHost(state?.host || activeHost);
  siteHint.textContent = state?.host
    ? state?.enabled
      ? "La extensión está activa en este sitio."
      : "La extensión está desactivada en este sitio."
    : "Abre un sitio HTTP o HTTPS para activar el control.";

  siteEnabled.disabled = !state?.host;
  siteEnabled.checked = Boolean(state?.enabled && state?.host);

  totalCount.textContent = String(total);
  successCount.textContent = String(success);
  pendingCount.textContent = String(pending);
  failCount.textContent = String(fail);

  const successAngle = total > 0 ? (360 * success) / total : 0;
  const pendingAngle = total > 0 ? (360 * pending) / total : 0;
  const failAngle = total > 0 ? Math.max(0, 360 - successAngle - pendingAngle) : 0;

  chart.style.setProperty("--success-angle", `${successAngle}deg`);
  chart.style.setProperty("--pending-angle", `${pendingAngle}deg`);
  chart.style.setProperty("--fail-angle", `${failAngle}deg`);
}

async function refresh() {
  await ensureActiveTab();

  if (!Number.isFinite(activeTabId) || !activeHost) {
    render({ host: "", enabled: false, counts: { pending: 0, success: 0, fail: 0 } });
    return;
  }

  const response = await runtimeSendMessage({
    type: "get_popup_state",
    tabId: activeTabId,
    host: activeHost
  });

  if (!response?.ok) {
    render({ host: activeHost, enabled: false, counts: { pending: 0, success: 0, fail: 0 } });
    return;
  }

  render(response);
}

async function setSiteEnabled(enabled) {
  if (!activeHost) return;
  await runtimeSendMessage({
    type: "set_site_enabled",
    host: activeHost,
    enabled
  });
  await refresh();
}

siteEnabled.addEventListener("change", (event) => {
  void setSiteEnabled(event.target.checked);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    if (refreshTimer) {
      clearInterval(refreshTimer);
      refreshTimer = null;
    }
    return;
  }

  void refresh();
  if (!refreshTimer) {
    refreshTimer = setInterval(() => {
      void refresh();
    }, REFRESH_MS);
  }
});

void refresh();
refreshTimer = setInterval(() => {
  void refresh();
}, REFRESH_MS);
