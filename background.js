const CHECK_URLS = [
  "https://www.gstatic.com/generate_204",
  "https://clients3.google.com/generate_204",
  "https://www.google.com/generate_204"
];

const CHECK_TIMEOUT_MS = 3500;
const GOOD_LATENCY_MS = 800;
const POOR_LATENCY_MS = 2500;
const ALARM_NAME = "connectivity-check";

const DNR_RULE_IDS = [1, 2];
const LOG_LIMIT = 500;
const CACHE_NAME = "extnet-cache-v1";
const CACHE_ENTRIES_KEY = "cacheEntries";
const CACHE_SETTINGS_KEY = "cacheSettings";
const RETRY_SETTINGS_KEY = "retrySettings";
const EXT_ENABLED_KEY = "extensionEnabled";

let httpLogs = [];
let errorLogs = [];
let logsLoaded = false;
let logsFlushTimer = null;
let logsDirty = false;

let cacheEntries = {};
let cacheLoaded = false;
let cacheFlushTimer = null;
let cacheDirty = false;

const DEFAULT_CACHE_SETTINGS = {
  enabled: false,
  extensions: ["js", "css", "html"]
};

const DEFAULT_RETRY_SETTINGS = {
  enabled: false,
  maxRetries: 5,
  baseDelayMs: 800
};

const retryTasks = new Map();

function nowIso() {
  return new Date().toISOString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isHttpUrl(url) {
  return url.startsWith("http://") || url.startsWith("https://");
}

function getFileExtension(url) {
  try {
    const parsed = new URL(url);
    const match = parsed.pathname.match(/\\.([a-z0-9]+)$/i);
    return match ? match[1].toLowerCase() : "";
  } catch (error) {
    return "";
  }
}

function trimLogList(list) {
  if (list.length <= LOG_LIMIT) return list;
  return list.slice(list.length - LOG_LIMIT);
}

function isRetryableError(error) {
  if (!error) return false;
  const text = String(error).toLowerCase();
  if (text.includes("blocked_by_client")) return false;
  if (text.includes("abort")) return false;
  return true;
}

async function getRetrySettings() {
  const stored = await chrome.storage.local.get([RETRY_SETTINGS_KEY]);
  return stored[RETRY_SETTINGS_KEY] ?? DEFAULT_RETRY_SETTINGS;
}

async function setRetrySettings(settings) {
  await chrome.storage.local.set({ [RETRY_SETTINGS_KEY]: settings });
}

async function getExtensionEnabled() {
  const stored = await chrome.storage.local.get([EXT_ENABLED_KEY]);
  return stored[EXT_ENABLED_KEY] ?? true;
}

async function setExtensionEnabled(enabled) {
  await chrome.storage.local.set({ [EXT_ENABLED_KEY]: enabled });
  if (!enabled) {
    await updateDataSaverRules(false);
    await setBadge("offline");
    await chrome.storage.local.set({
      connectivity: { status: "disabled", latencyMs: null, checkedAt: nowIso() }
    });
  } else {
    await runCheck();
  }
}

async function loadLogs() {
  if (logsLoaded) return;
  const stored = await chrome.storage.local.get(["httpLogs", "errorLogs"]);
  httpLogs = Array.isArray(stored.httpLogs) ? stored.httpLogs : [];
  errorLogs = Array.isArray(stored.errorLogs) ? stored.errorLogs : [];
  logsLoaded = true;
}

function scheduleLogsFlush() {
  logsDirty = true;
  if (logsFlushTimer) return;
  logsFlushTimer = setTimeout(async () => {
    logsFlushTimer = null;
    if (!logsDirty) return;
    logsDirty = false;
    await chrome.storage.local.set({ httpLogs, errorLogs });
  }, 2000);
}

async function addHttpLog(details) {
  await loadLogs();
  httpLogs.push({
    url: details.url,
    method: details.method,
    statusCode: details.statusCode,
    type: details.type,
    tabId: details.tabId,
    timeStamp: details.timeStamp
  });
  httpLogs = trimLogList(httpLogs);
  scheduleLogsFlush();
}

async function addErrorLog(details, retryMeta = null) {
  await loadLogs();
  const entry = {
    id: crypto.randomUUID(),
    url: details.url,
    method: details.method,
    error: details.error,
    type: details.type,
    tabId: details.tabId,
    timeStamp: details.timeStamp,
    retry: retryMeta
  };
  errorLogs.push(entry);
  errorLogs = trimLogList(errorLogs);
  scheduleLogsFlush();
  return entry;
}

async function updateErrorLog(id, patch) {
  await loadLogs();
  const index = errorLogs.findIndex((item) => item.id === id);
  if (index === -1) return;
  errorLogs[index] = {
    ...errorLogs[index],
    ...patch,
    retry: {
      ...errorLogs[index].retry,
      ...(patch.retry || {})
    }
  };
  scheduleLogsFlush();
}

async function loadCacheMeta() {
  if (cacheLoaded) return;
  const stored = await chrome.storage.local.get([CACHE_ENTRIES_KEY]);
  cacheEntries = stored[CACHE_ENTRIES_KEY] ?? {};
  cacheLoaded = true;
}

function scheduleCacheFlush() {
  cacheDirty = true;
  if (cacheFlushTimer) return;
  cacheFlushTimer = setTimeout(async () => {
    cacheFlushTimer = null;
    if (!cacheDirty) return;
    cacheDirty = false;
    await chrome.storage.local.set({ [CACHE_ENTRIES_KEY]: cacheEntries });
  }, 2000);
}

function pruneCacheEntries() {
  const entries = Object.values(cacheEntries);
  if (entries.length <= LOG_LIMIT) return;
  entries.sort((a, b) => (a.cachedAt || "").localeCompare(b.cachedAt || ""));
  const trimmed = entries.slice(entries.length - LOG_LIMIT);
  cacheEntries = trimmed.reduce((acc, item) => {
    acc[item.url] = item;
    return acc;
  }, {});
}

async function getCacheSettings() {
  const stored = await chrome.storage.local.get([CACHE_SETTINGS_KEY]);
  return stored[CACHE_SETTINGS_KEY] ?? DEFAULT_CACHE_SETTINGS;
}

async function setCacheSettings(settings) {
  await chrome.storage.local.set({ [CACHE_SETTINGS_KEY]: settings });
}

function shouldCacheUrl(url, settings) {
  if (!settings.enabled) return false;
  const extension = getFileExtension(url);
  if (!extension) return false;
  return settings.extensions.includes(extension);
}

async function cacheResponse(url, response) {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(url, response.clone());
  await loadCacheMeta();
  cacheEntries[url] = {
    url,
    status: response.status,
    cachedAt: nowIso()
  };
  pruneCacheEntries();
  scheduleCacheFlush();
}

async function cacheResource(url) {
  if (!isHttpUrl(url)) return { ok: false, reason: "invalid_url" };
  try {
    const response = await fetch(url, { credentials: "include" });
    await cacheResponse(url, response);
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, error };
  }
}

async function maybeCacheRequest(details) {
  if (details.tabId === -1) return;
  if (details.initiator?.startsWith("chrome-extension://")) return;
  const settings = await getCacheSettings();
  if (!shouldCacheUrl(details.url, settings)) return;
  await cacheResource(details.url);
}

async function retryFetch(url, settings, logId) {
  const maxRetries = Math.max(0, settings.maxRetries ?? DEFAULT_RETRY_SETTINGS.maxRetries);
  const baseDelay = Math.max(200, settings.baseDelayMs ?? DEFAULT_RETRY_SETTINGS.baseDelayMs);
  let lastError = "";

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    const delayMs = baseDelay * Math.pow(2, attempt - 1);
    await updateErrorLog(logId, {
      retry: {
        status: "retrying",
        attempt,
        maxRetries,
        lastError,
        updatedAt: nowIso()
      }
    });
    await sleep(delayMs);

    try {
      const response = await fetch(url, { cache: "no-store", credentials: "include" });
      await updateErrorLog(logId, {
        retry: {
          status: "recovered",
          attempt,
          maxRetries,
          httpStatus: response.status,
          updatedAt: nowIso()
        }
      });

      const cacheSettings = await getCacheSettings();
      if (shouldCacheUrl(url, cacheSettings)) {
        await cacheResponse(url, response);
      }
      return;
    } catch (error) {
      lastError = error?.message ?? String(error);
    }
  }

  await updateErrorLog(logId, {
    retry: {
      status: "gave_up",
      attempt: maxRetries,
      maxRetries,
      lastError,
      updatedAt: nowIso()
    }
  });
}

async function queueRetry(details, settings) {
  const logEntry = await addErrorLog(details, {
    status: "queued",
    attempt: 0,
    maxRetries: settings.maxRetries,
    lastError: details.error,
    updatedAt: nowIso()
  });

  if (!logEntry) return;
  if (retryTasks.has(logEntry.id)) return;
  retryTasks.set(logEntry.id, true);

  try {
    await retryFetch(details.url, settings, logEntry.id);
  } finally {
    retryTasks.delete(logEntry.id);
  }
}

async function handleNetworkError(details) {
  const settings = await getRetrySettings();
  const retryable = settings.enabled && details.method === "GET" && isRetryableError(details.error);

  if (retryable) {
    await queueRetry(details, settings);
    return;
  }

  const retryMeta = settings.enabled
    ? {
        status: "skipped",
        attempt: 0,
        maxRetries: settings.maxRetries,
        lastError: details.error,
        updatedAt: nowIso(),
        reason: details.method !== "GET" ? "method" : "non_retryable"
      }
    : null;

  await addErrorLog(details, retryMeta);
}

async function timedFetch(url, timeoutMs) {
  const controller = new AbortController();
  const started = Date.now();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    await fetch(url, {
      method: "GET",
      cache: "no-store",
      mode: "no-cors",
      signal: controller.signal
    });

    const latencyMs = Date.now() - started;
    return { ok: true, latencyMs };
  } catch (error) {
    return { ok: false, error };
  } finally {
    clearTimeout(timer);
  }
}

function classifyLatency(latencyMs) {
  if (latencyMs <= GOOD_LATENCY_MS) return "good";
  if (latencyMs <= POOR_LATENCY_MS) return "poor";
  return "poor";
}

async function checkConnectivity() {
  for (const url of CHECK_URLS) {
    const result = await timedFetch(url, CHECK_TIMEOUT_MS);
    if (result.ok) {
      return {
        status: classifyLatency(result.latencyMs),
        latencyMs: result.latencyMs,
        checkedAt: nowIso()
      };
    }
  }

  return {
    status: "offline",
    latencyMs: null,
    checkedAt: nowIso()
  };
}

function buildDataSaverRules() {
  return [
    {
      id: 1,
      priority: 1,
      action: { type: "block" },
      condition: {
        resourceTypes: ["image"],
        urlFilter: "*",
        isUrlFilterCaseSensitive: false
      }
    },
    {
      id: 2,
      priority: 1,
      action: { type: "block" },
      condition: {
        resourceTypes: ["media"],
        urlFilter: "*",
        isUrlFilterCaseSensitive: false
      }
    }
  ];
}

async function updateDataSaverRules(shouldBlock) {
  const addRules = shouldBlock ? buildDataSaverRules() : [];
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: DNR_RULE_IDS,
    addRules
  });
}

async function setBadge(status) {
  let text = "";
  let color = "#6b7280";

  if (status === "good") {
    text = "OK";
    color = "#10b981";
  } else if (status === "poor") {
    text = "LOW";
    color = "#f59e0b";
  } else if (status === "offline") {
    text = "OFF";
    color = "#ef4444";
  } else {
    text = "?";
  }

  await chrome.action.setBadgeText({ text });
  await chrome.action.setBadgeBackgroundColor({ color });
}

async function getState() {
  const stored = await chrome.storage.local.get(["dataSaverEnabled", "connectivity"]);
  return {
    dataSaverEnabled: stored.dataSaverEnabled ?? true,
    connectivity: stored.connectivity ?? {
      status: "unknown",
      latencyMs: null,
      checkedAt: null
    }
  };
}

async function applyConnectivityUpdate(connectivity) {
  const { dataSaverEnabled } = await getState();
  await chrome.storage.local.set({ connectivity });
  await setBadge(connectivity.status);
  await updateDataSaverRules(dataSaverEnabled && connectivity.status !== "good");
}

async function runCheck() {
  const enabled = await getExtensionEnabled();
  if (!enabled) {
    return { status: "disabled", latencyMs: null, checkedAt: nowIso() };
  }
  const connectivity = await checkConnectivity();
  await applyConnectivityUpdate(connectivity);
  return connectivity;
}

async function ensureAlarm() {
  const alarm = await chrome.alarms.get(ALARM_NAME);
  if (!alarm) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const stored = await chrome.storage.local.get(["dataSaverEnabled"]);
  if (stored.dataSaverEnabled === undefined) {
    await chrome.storage.local.set({ dataSaverEnabled: true });
  }

  const extEnabled = await chrome.storage.local.get([EXT_ENABLED_KEY]);
  if (extEnabled[EXT_ENABLED_KEY] === undefined) {
    await chrome.storage.local.set({ [EXT_ENABLED_KEY]: true });
  }

  const cacheSettings = await chrome.storage.local.get([CACHE_SETTINGS_KEY]);
  if (!cacheSettings[CACHE_SETTINGS_KEY]) {
    await setCacheSettings(DEFAULT_CACHE_SETTINGS);
  }

  const retrySettings = await chrome.storage.local.get([RETRY_SETTINGS_KEY]);
  if (!retrySettings[RETRY_SETTINGS_KEY]) {
    await setRetrySettings(DEFAULT_RETRY_SETTINGS);
  }

  await ensureAlarm();
  await runCheck();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  await runCheck();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await runCheck();
  }
});

chrome.webRequest.onCompleted.addListener(
  (details) => {
    if (details.tabId === -1) return;
    void getExtensionEnabled().then((enabled) => {
      if (!enabled) return;
      void addHttpLog(details);
      void maybeCacheRequest(details);
    });
  },
  { urls: ["<all_urls>"] }
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    if (details.tabId === -1) return;
    void getExtensionEnabled().then((enabled) => {
      if (!enabled) return;
      void handleNetworkError(details);
    });
  },
  { urls: ["<all_urls>"] }
);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "get_status") {
    getState().then(sendResponse);
    return true;
  }

  if (message?.type === "toggle_data_saver") {
    const enabled = Boolean(message.enabled);
    chrome.storage.local.set({ dataSaverEnabled: enabled }).then(async () => {
      const { connectivity } = await getState();
      await updateDataSaverRules(enabled && connectivity.status !== "good");
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === "recheck") {
    runCheck().then((connectivity) => sendResponse({ ok: true, connectivity }));
    return true;
  }

  if (message?.type === "get_logs") {
    Promise.all([
      loadLogs(),
      loadCacheMeta(),
      getRetrySettings(),
      getExtensionEnabled()
    ]).then(([, , retrySettings, extensionEnabled]) => {
      sendResponse({
        ok: true,
        httpLogs,
        errorLogs,
        retrySettings,
        extensionEnabled
      });
    });
    return true;
  }

  if (message?.type === "clear_logs") {
    httpLogs = [];
    errorLogs = [];
    chrome.storage.local.set({ httpLogs: [], errorLogs: [] }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === "get_cache_state") {
    Promise.all([loadCacheMeta(), getCacheSettings(), getExtensionEnabled()]).then(
      ([_, settings, extensionEnabled]) => {
      const entries = Object.values(cacheEntries).sort((a, b) =>
        (b.cachedAt || "").localeCompare(a.cachedAt || "")
      );
      sendResponse({
        ok: true,
        cacheSettings: settings,
        cacheEntries: entries,
        extensionEnabled
      });
    });
    return true;
  }

  if (message?.type === "set_extension_enabled") {
    const enabled = Boolean(message.enabled);
    setExtensionEnabled(enabled).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "set_cache_settings") {
    const settings = {
      enabled: Boolean(message.settings?.enabled),
      extensions: Array.isArray(message.settings?.extensions)
        ? message.settings.extensions
        : DEFAULT_CACHE_SETTINGS.extensions
    };
    setCacheSettings(settings).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "set_retry_settings") {
    const settings = {
      enabled: Boolean(message.settings?.enabled),
      maxRetries: Number.isFinite(message.settings?.maxRetries)
        ? Math.max(0, message.settings.maxRetries)
        : DEFAULT_RETRY_SETTINGS.maxRetries,
      baseDelayMs: Number.isFinite(message.settings?.baseDelayMs)
        ? Math.max(200, message.settings.baseDelayMs)
        : DEFAULT_RETRY_SETTINGS.baseDelayMs
    };
    setRetrySettings(settings).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "clear_cache") {
    caches
      .delete(CACHE_NAME)
      .then(() => {
        cacheEntries = {};
        return chrome.storage.local.set({ [CACHE_ENTRIES_KEY]: {} });
      })
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
