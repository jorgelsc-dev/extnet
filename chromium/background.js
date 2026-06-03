const ext = globalThis.browser ?? globalThis.chrome;
const hasBrowserPromise = Boolean(globalThis.browser);

const SITE_SETTINGS_KEY = "extnet_site_settings";

const tabStates = new Map();
const requestIndex = new Map();
let cachedSiteSettings = null;

function nowIso() {
  return new Date().toISOString();
}

function isHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function normalizeHost(value) {
  try {
    return String(value || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

function getHostFromUrl(value) {
  try {
    return new URL(String(value || "")).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function storageGet(keys) {
  if (hasBrowserPromise) return ext.storage.local.get(keys);
  return new Promise((resolve) => ext.storage.local.get(keys, resolve));
}

function storageSet(items) {
  if (hasBrowserPromise) return ext.storage.local.set(items);
  return new Promise((resolve) => ext.storage.local.set(items, resolve));
}

function createCounts() {
  return { pending: 0, success: 0, fail: 0 };
}

function createTabState(host) {
  return {
    host,
    sessionId: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    counts: createCounts(),
    updatedAt: nowIso()
  };
}

function ensureTabState(tabId, host) {
  let state = tabStates.get(tabId);
  if (!state) {
    state = createTabState(host);
    tabStates.set(tabId, state);
    return state;
  }

  if (host && state.host !== host) {
    state = createTabState(host);
    tabStates.set(tabId, state);
    return state;
  }

  if (host && !state.host) {
    state.host = host;
  }

  return state;
}

function syncTabSession(tabId, host) {
  const normalizedHost = normalizeHost(host);
  if (!normalizedHost) return null;
  const state = createTabState(normalizedHost);
  tabStates.set(tabId, state);
  return state;
}

function getSessionForRequest(details) {
  const record = requestIndex.get(details.requestId);
  if (record) return record;

  const tabId = Number(details.tabId);
  if (!Number.isFinite(tabId) || tabId < 0) return null;

  return { tabId, sessionId: tabStates.get(tabId)?.sessionId || "" };
}

function startRequest(details) {
  const tabId = Number(details.tabId);
  if (!Number.isFinite(tabId) || tabId < 0) return;
  if (!isHttpUrl(details.url)) return;

  const host = getHostFromUrl(details.type === "main_frame" ? details.url : details.documentUrl || details.initiator || details.url);
  const state = ensureTabState(tabId, host);

  state.counts.pending += 1;
  state.updatedAt = nowIso();
  requestIndex.set(details.requestId, { tabId, sessionId: state.sessionId });
}

function finishRequest(details, outcome) {
  const record = getSessionForRequest(details);
  const tabId = Number(record?.tabId ?? details.tabId);
  if (!Number.isFinite(tabId) || tabId < 0) {
    requestIndex.delete(details.requestId);
    return;
  }

  const state = tabStates.get(tabId);
  if (!state || record?.sessionId !== state.sessionId) {
    requestIndex.delete(details.requestId);
    return;
  }

  if (state.counts.pending > 0) state.counts.pending -= 1;
  if (outcome === "success") state.counts.success += 1;
  if (outcome === "fail") state.counts.fail += 1;
  state.updatedAt = nowIso();
  requestIndex.delete(details.requestId);
}

function isIgnoredNetworkError(error) {
  const value = String(error || "").toLowerCase();
  if (!value) return false;
  if (value.includes("abort")) return true;
  if (value.includes("blocked_by_client")) return true;
  if (value.includes("canceled")) return true;
  if (value.includes("cancelled")) return true;
  if (value.includes("ns_binding_aborted")) return true;
  return false;
}

async function loadSiteSettings() {
  if (cachedSiteSettings) return cachedSiteSettings;
  const stored = await storageGet([SITE_SETTINGS_KEY]);
  const raw = stored?.[SITE_SETTINGS_KEY];
  cachedSiteSettings = raw && typeof raw === "object" ? { ...raw } : {};
  return cachedSiteSettings;
}

async function setSiteEnabled(host, enabled) {
  const normalized = normalizeHost(host);
  if (!normalized) return {};

  const settings = await loadSiteSettings();
  if (enabled) {
    settings[normalized] = true;
  } else {
    delete settings[normalized];
  }

  cachedSiteSettings = settings;
  await storageSet({ [SITE_SETTINGS_KEY]: settings });
  return settings;
}

async function getPopupState(tabId, hostHint) {
  const host = normalizeHost(hostHint);
  const settings = await loadSiteSettings();
  const state = Number.isFinite(tabId) ? tabStates.get(tabId) : null;
  const counts = state?.counts || createCounts();
  const activeHost = state?.host || host;

  return {
    ok: true,
    host: activeHost,
    enabled: Boolean(activeHost && settings[activeHost]),
    counts: { ...counts },
    total: counts.pending + counts.success + counts.fail,
    updatedAt: state?.updatedAt || null
  };
}

ext.webRequest.onBeforeRequest.addListener(
  (details) => {
    startRequest(details);
  },
  { urls: ["<all_urls>"] }
);

ext.webRequest.onCompleted.addListener(
  (details) => {
    finishRequest(details, "success");
  },
  { urls: ["<all_urls>"] }
);

ext.webRequest.onErrorOccurred.addListener(
  (details) => {
    if (isIgnoredNetworkError(details.error)) {
      finishRequest(details, null);
      return;
    }
    finishRequest(details, "fail");
  },
  { urls: ["<all_urls>"] }
);

ext.tabs?.onRemoved?.addListener((tabId) => {
  tabStates.delete(tabId);
  for (const [requestId, record] of requestIndex.entries()) {
    if (record.tabId === tabId) requestIndex.delete(requestId);
  }
});

ext.tabs?.onUpdated?.addListener((tabId, changeInfo, tab) => {
  const url = changeInfo?.url || tab?.url || "";
  if (!isHttpUrl(url)) return;
  syncTabSession(tabId, getHostFromUrl(url));
});

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "get_popup_state") {
    const tabId = Number(message.tabId);
    const host = normalizeHost(message.host);
    getPopupState(tabId, host).then(sendResponse);
    return true;
  }

  if (message?.type === "set_site_enabled") {
    setSiteEnabled(message.host, Boolean(message.enabled)).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  return false;
});
