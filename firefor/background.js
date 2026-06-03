const ext = globalThis.browser ?? globalThis.chrome;

const isFirefox = typeof ext?.runtime?.getBrowserInfo === "function";
const supportsDnr = !isFirefox && Boolean(ext?.declarativeNetRequest?.updateDynamicRules);
const supportsBlocking = Boolean(ext?.webRequest?.onBeforeRequest);

let blockingListenerReady = false;
let dataSaverBlockState = { enabled: false, allowedHosts: [] };
let pendingRequests = new Map();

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
const SITE_PERMISSIONS_KEY = "sitePermissions";

let httpLogs = [];
let errorLogs = [];
let logsLoaded = false;
let logsFlushTimer = null;
let logsDirty = false;

let cacheEntries = {};
let cacheLoaded = false;
let cacheFlushTimer = null;
let cacheDirty = false;

const tabHostMap = new Map();

let cachedRetrySettings = null;
let cachedCacheSettings = null;
let cachedCacheMatchers = null;
let cachedSitePermissions = null;
let cachedExtensionEnabled = null;
let cachedAllowedHosts = [];
let retrySettingsLoaded = false;
let cacheSettingsLoaded = false;
let sitePermissionsLoaded = false;
let extensionEnabledLoaded = false;


const DEFAULT_CACHE_SETTINGS = {
  enabled: false,
  contentTypes: ["text/html", "text/css", "application/javascript"],
  exclusions: ["/api/"],
  excludeHosts: [],
  excludeQueryKeys: [],
  onlySuccess: true,
  cacheAll: false
};

const DEFAULT_RETRY_SETTINGS = {
  enabled: false,
  maxRetries: 0,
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

function normalizeHost(host) {
  return String(host || "").trim().toLowerCase();
}

function getHostFromUrl(url) {
  try {
    return new URL(url).hostname;
  } catch (error) {
    return "";
  }
}

function getInitiatorUrl(details) {
  if (details?.initiator && details.initiator !== "null") return details.initiator;
  if (details?.documentUrl) return details.documentUrl;
  if (details?.type === "main_frame" || details?.type === "sub_frame") return details.url;
  return details?.url;
}

function updateTabHost(details) {
  if (!details || details.tabId === -1) return;
  if (details.type !== "main_frame") return;
  const host = getHostFromUrl(details.url);
  if (!host) return;
  tabHostMap.set(details.tabId, { host, updatedAt: nowIso() });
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

function normalizeMime(value) {
  return String(value || "").split(";")[0].trim().toLowerCase();
}

function getHeaderValue(headers, name) {
  if (!Array.isArray(headers)) return "";
  const needle = name.toLowerCase();
  const header = headers.find((item) => item?.name?.toLowerCase() === needle);
  return header?.value || "";
}

function mapMimeToExtension(mime) {
  const value = normalizeMime(mime);
  if (!value) return "";
  if (value.includes("javascript")) return "js";
  if (value === "text/css") return "css";
  if (value === "text/html") return "html";
  if (value === "application/json" || value === "text/json") return "json";
  if (value === "image/png") return "png";
  if (value === "image/jpeg" || value === "image/jpg") return "jpg";
  if (value === "image/svg+xml") return "svg";
  if (value === "image/webp") return "webp";
  if (value === "image/gif") return "gif";
  return "";
}

function mapExtensionToMime(extension) {
  const value = String(extension || "").trim().toLowerCase();
  if (!value) return "";
  if (value === "js" || value === "mjs") return "application/javascript";
  if (value === "css") return "text/css";
  if (value === "html" || value === "htm") return "text/html";
  if (value === "json") return "application/json";
  if (["png", "jpg", "jpeg", "svg", "webp", "gif", "ico", "bmp", "avif"].includes(value)) {
    return "image/*";
  }
  if (["woff", "woff2", "ttf", "otf", "eot"].includes(value)) {
    return "font/*";
  }
  return "";
}

function matchesContentTypeRule(contentType, rule) {
  if (!contentType || !rule) return false;
  if (rule.endsWith("/*")) {
    return contentType.startsWith(rule.slice(0, -1));
  }
  return contentType === rule;
}

function matchesSelectedContentType(settings, url, fallbackExtension = "", meta = {}) {
  const rules = Array.isArray(settings.contentTypes)
    ? settings.contentTypes
      .map((item) => normalizeMime(item))
      .filter(Boolean)
    : [];
  if (!rules.length) return false;

  const mime = normalizeMime(meta.contentType || meta.mime);
  if (mime && rules.some((rule) => matchesContentTypeRule(mime, rule))) {
    return true;
  }

  const extension = String(fallbackExtension || getFileExtension(url)).toLowerCase();
  const mappedMime = mapExtensionToMime(extension);
  if (!mappedMime) return false;
  return rules.some((rule) => matchesContentTypeRule(mappedMime, rule));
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
  return ensureRetrySettingsLoaded();
}

async function getSitePermissions() {
  return ensureSitePermissionsLoaded();
}

async function setSitePermission(host, enabled) {
  const normalized = normalizeHost(host);
  if (!normalized) return null;
  const permissions = await getSitePermissions();
  permissions[normalized] = { enabled: Boolean(enabled), updatedAt: nowIso() };
  await ext.storage.local.set({ [SITE_PERMISSIONS_KEY]: permissions });
  cachedSitePermissions = permissions;
  cachedAllowedHosts = computeAllowedHosts(permissions);
  return permissions;
}

async function getAllowedHosts() {
  await ensureSitePermissionsLoaded();
  return cachedAllowedHosts;
}

async function isHostAllowed(host) {
  const normalized = normalizeHost(host);
  if (!normalized) return false;
  const permissions = await getSitePermissions();
  return permissions[normalized]?.enabled === true;
}

async function isDetailsAllowed(details) {
  const initiatorUrl = getInitiatorUrl(details);
  const host = getHostFromUrl(initiatorUrl);
  return isHostAllowed(host);
}

async function setRetrySettings(settings) {
  const normalized = normalizeRetrySettings(settings);
  cachedRetrySettings = normalized;
  retrySettingsLoaded = true;
  await ext.storage.local.set({ [RETRY_SETTINGS_KEY]: normalized });
  return normalized;
}

async function getExtensionEnabled() {
  return ensureExtensionEnabledLoaded();
}

async function setExtensionEnabled(enabled) {
  cachedExtensionEnabled = Boolean(enabled);
  extensionEnabledLoaded = true;
  await ext.storage.local.set({ [EXT_ENABLED_KEY]: enabled });
  if (!enabled) {
    await updateDataSaverRules(false);
    await setBadge("offline");
    await ext.storage.local.set({
      connectivity: { status: "disabled", latencyMs: null, checkedAt: nowIso() }
    });
  } else {
    await runCheck();
  }
}

async function loadLogs() {
  if (logsLoaded) return;
  const stored = await ext.storage.local.get(["httpLogs", "errorLogs"]);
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
    await ext.storage.local.set({ httpLogs, errorLogs });
  }, 2000);
}

async function addHttpLog(details) {
  await loadLogs();
  const contentLengthRaw = getHeaderValue(details.responseHeaders, "content-length");
  const contentLength = Number.parseInt(contentLengthRaw, 10);
  const mime = normalizeMime(getHeaderValue(details.responseHeaders, "content-type"));
  httpLogs.push({
    url: details.url,
    method: details.method,
    statusCode: details.statusCode,
    type: details.type,
    tabId: details.tabId,
    timeStamp: details.timeStamp,
    contentLength: Number.isFinite(contentLength) ? contentLength : null,
    mime,
    ext: mapMimeToExtension(mime) || getFileExtension(details.url)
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
  const stored = await ext.storage.local.get([CACHE_ENTRIES_KEY]);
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
    await ext.storage.local.set({ [CACHE_ENTRIES_KEY]: cacheEntries });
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

function normalizePatterns(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => String(item || "").trim())
    .filter((item) => item.length > 0);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&");
}

function wildcardToRegex(pattern) {
  const escaped = escapeRegex(pattern).replace(/\\\\\\*/g, ".*");
  return new RegExp(escaped, "i");
}

function compilePatterns(patterns) {
  return normalizePatterns(patterns)
    .map((pattern) => {
      try {
        return wildcardToRegex(pattern);
      } catch (error) {
        return null;
      }
    })
    .filter(Boolean);
}

function buildCacheMatchers(settings) {
  return {
    url: compilePatterns(settings.exclusions),
    host: compilePatterns(settings.excludeHosts),
    queryKeys: normalizePatterns(settings.excludeQueryKeys).map((item) => item.toLowerCase())
  };
}

function normalizeCacheSettings(current) {
  const source = current ?? DEFAULT_CACHE_SETTINGS;
  return {
    ...DEFAULT_CACHE_SETTINGS,
    ...source,
    contentTypes: Array.isArray(source.contentTypes)
      ? source.contentTypes
      : DEFAULT_CACHE_SETTINGS.contentTypes,
    exclusions: Array.isArray(source.exclusions) ? normalizePatterns(source.exclusions) : [],
    excludeHosts: Array.isArray(source.excludeHosts) ? normalizePatterns(source.excludeHosts) : [],
    excludeQueryKeys: Array.isArray(source.excludeQueryKeys)
      ? normalizePatterns(source.excludeQueryKeys)
      : [],
    onlySuccess: Boolean(source.onlySuccess),
    cacheAll: Boolean(source.cacheAll)
  };
}

function normalizeRetrySettings(settings) {
  const source = settings ?? DEFAULT_RETRY_SETTINGS;
  return {
    enabled: Boolean(source.enabled),
    maxRetries: Number.isFinite(source.maxRetries)
      ? Math.min(100, Math.max(0, source.maxRetries))
      : DEFAULT_RETRY_SETTINGS.maxRetries,
    baseDelayMs: Number.isFinite(source.baseDelayMs)
      ? Math.max(200, source.baseDelayMs)
      : DEFAULT_RETRY_SETTINGS.baseDelayMs
  };
}

function computeAllowedHosts(permissions) {
  return Object.entries(permissions || {})
    .filter(([, value]) => value?.enabled)
    .map(([host]) => host);
}

async function ensureRetrySettingsLoaded() {
  if (retrySettingsLoaded && cachedRetrySettings) return cachedRetrySettings;
  const stored = await ext.storage.local.get([RETRY_SETTINGS_KEY]);
  cachedRetrySettings = normalizeRetrySettings(stored[RETRY_SETTINGS_KEY]);
  retrySettingsLoaded = true;
  return cachedRetrySettings;
}

async function ensureCacheSettingsLoaded() {
  if (cacheSettingsLoaded && cachedCacheSettings) return cachedCacheSettings;
  const stored = await ext.storage.local.get([CACHE_SETTINGS_KEY]);
  cachedCacheSettings = normalizeCacheSettings(stored[CACHE_SETTINGS_KEY]);
  cachedCacheMatchers = buildCacheMatchers(cachedCacheSettings);
  cacheSettingsLoaded = true;
  return cachedCacheSettings;
}

async function ensureSitePermissionsLoaded() {
  if (sitePermissionsLoaded && cachedSitePermissions) return cachedSitePermissions;
  const stored = await ext.storage.local.get([SITE_PERMISSIONS_KEY]);
  cachedSitePermissions = stored[SITE_PERMISSIONS_KEY] ?? {};
  cachedAllowedHosts = computeAllowedHosts(cachedSitePermissions);
  sitePermissionsLoaded = true;
  return cachedSitePermissions;
}

async function ensureExtensionEnabledLoaded() {
  if (extensionEnabledLoaded && cachedExtensionEnabled !== null) {
    return cachedExtensionEnabled;
  }
  const stored = await ext.storage.local.get([EXT_ENABLED_KEY]);
  cachedExtensionEnabled = stored[EXT_ENABLED_KEY] ?? true;
  extensionEnabledLoaded = true;
  return cachedExtensionEnabled;
}

async function getCacheSettings() {
  return ensureCacheSettingsLoaded();
}

async function setCacheSettings(settings) {
  const normalized = normalizeCacheSettings(settings);
  cachedCacheSettings = normalized;
  cachedCacheMatchers = buildCacheMatchers(normalized);
  cacheSettingsLoaded = true;
  await ext.storage.local.set({ [CACHE_SETTINGS_KEY]: normalized });
  return normalized;
}

function shouldCacheUrl(url, settings, matchers, fallbackExtension = "", meta = {}) {
  if (!settings.enabled) return false;
  if (isUrlExcluded(url, matchers)) return false;
  if (isHostExcluded(meta.host || getHostFromUrl(url), matchers)) return false;
  if (hasExcludedQueryKey(url, matchers)) return false;

  const method = String(meta.method || "").toUpperCase();
  if (method && method !== "GET") return false;

  const statusCode = Number(meta.statusCode);
  if (!Number.isFinite(statusCode) || statusCode !== 200) return false;

  return matchesSelectedContentType(settings, url, fallbackExtension, meta);
}

function isUrlExcluded(url, matchers) {
  const patterns = matchers?.url || [];
  if (!patterns.length) return false;
  return patterns.some((pattern) => pattern.test(url));
}

function isHostExcluded(host, matchers) {
  const normalized = normalizeHost(host);
  const patterns = matchers?.host || [];
  if (!normalized || !patterns.length) return false;
  return patterns.some((pattern) => pattern.test(normalized));
}

function hasExcludedQueryKey(url, matchers) {
  const keys = matchers?.queryKeys || [];
  if (!keys.length) return false;
  try {
    const parsed = new URL(url);
    for (const key of keys) {
      if (parsed.searchParams.has(key)) return true;
    }
    return false;
  } catch (error) {
    return false;
  }
}

function isCacheEntryExcluded(entry, settings, matchers) {
  if (!entry?.url) return false;
  if (isUrlExcluded(entry.url, matchers)) return true;
  const hosts = Array.isArray(entry.hosts) && entry.hosts.length
    ? entry.hosts
    : [getHostFromUrl(entry.url)];
  if (hosts.some((host) => isHostExcluded(host, matchers))) return true;
  if (hasExcludedQueryKey(entry.url, matchers)) return true;
  return false;
}

async function purgeExcludedCache(settings, matchers) {
  await loadCacheMeta();
  const removedUrls = [];
  Object.values(cacheEntries).forEach((entry) => {
    if (!entry?.url) return;
    if (!isUrlExcluded(entry.url, matchers)) return;
    delete cacheEntries[entry.url];
    removedUrls.push(entry.url);
  });

  if (removedUrls.length) {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(removedUrls.map((url) => cache.delete(url)));
    scheduleCacheFlush();
  }
}

async function purgeCacheForSettings(settings, matchers) {
  await loadCacheMeta();
  const removedUrls = [];
  Object.values(cacheEntries).forEach((entry) => {
    if (!isCacheEntryExcluded(entry, settings, matchers)) return;
    delete cacheEntries[entry.url];
    removedUrls.push(entry.url);
  });

  if (removedUrls.length) {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(removedUrls.map((url) => cache.delete(url)));
    scheduleCacheFlush();
  }
}

async function cacheResponse(url, response, meta = {}) {
  const cache = await caches.open(CACHE_NAME);
  await cache.put(url, response.clone());
  await loadCacheMeta();
  const previous = cacheEntries[url] || { url };
  const prevHosts = Array.isArray(previous.hosts) ? previous.hosts : [];
  const prevTabIds = Array.isArray(previous.tabIds) ? previous.tabIds : [];
  const hosts = new Set(prevHosts.map((host) => normalizeHost(host)).filter(Boolean));
  const tabIds = new Set(
    prevTabIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))
  );

  if (meta.host) hosts.add(normalizeHost(meta.host));
  if (Number.isFinite(meta.tabId)) tabIds.add(meta.tabId);

  cacheEntries[url] = {
    ...previous,
    url,
    status: response.status,
    cachedAt: nowIso(),
    ext: meta.ext || previous.ext || "",
    mime: meta.mime || previous.mime || "",
    hosts: Array.from(hosts),
    tabIds: Array.from(tabIds)
  };
  pruneCacheEntries();
  scheduleCacheFlush();
}

async function fetchForCache(url, options) {
  return await fetch(url, options);
}

async function cacheResource(url, meta = {}) {
  if (!isHttpUrl(url)) return { ok: false, reason: "invalid_url" };
  try {
    let response;
    try {
      response = await fetchForCache(url, { credentials: "include" });
    } catch (error) {
      response = await fetchForCache(url, {
        mode: "no-cors",
        cache: "no-store",
        credentials: "omit"
      });
    }
    await cacheResponse(url, response, meta);
    return { ok: response.ok, status: response.status };
  } catch (error) {
    return { ok: false, error };
  }
}

async function maybeCacheRequest(details) {
  if (details.tabId === -1) return;
  const initiator = details.initiator || "";
  if (initiator.startsWith("chrome-extension://") || initiator.startsWith("moz-extension://")) {
    return;
  }
  if (details.method !== "GET") return;
  const settings = await getCacheSettings();
  const matchers = cachedCacheMatchers;
  const initiatorUrl = getInitiatorUrl(details);
  const host = getHostFromUrl(initiatorUrl);
  const mime = getHeaderValue(details.responseHeaders, "content-type");
  const headerExtension = mapMimeToExtension(mime);
  const urlExtension = getFileExtension(details.url);
  const extension = urlExtension || headerExtension;
  if (!shouldCacheUrl(details.url, settings, matchers, extension, {
    host,
    method: details.method,
    statusCode: details.statusCode,
    contentType: mime
  })) {
    return;
  }
  await cacheResource(details.url, {
    tabId: details.tabId,
    host,
    ext: extension,
    mime: normalizeMime(mime)
  });
}

async function retryFetch(url, settings, logId, meta = {}) {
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
      const responseContentType = response.headers.get("content-type") || meta.mime || "";
      const extFromUrl = getFileExtension(url);
      const extFromMime = mapMimeToExtension(responseContentType);
      const ext = meta.ext || extFromUrl || extFromMime;
      const matchers = cachedCacheMatchers;
      if (shouldCacheUrl(url, cacheSettings, matchers, ext, {
        host: meta.host,
        method: "GET",
        statusCode: response.status,
        contentType: responseContentType
      })) {
        await cacheResponse(url, response, { ...meta, ext });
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
    const initiatorUrl = getInitiatorUrl(details);
    const host = getHostFromUrl(initiatorUrl);
    const mime = getHeaderValue(details.responseHeaders, "content-type");
    const headerExtension = mapMimeToExtension(mime);
    const urlExtension = getFileExtension(details.url);
    const extension = urlExtension || headerExtension;
    await retryFetch(details.url, settings, logEntry.id, {
      tabId: details.tabId,
      host,
      ext: extension,
      mime: normalizeMime(mime)
    });
  } finally {
    retryTasks.delete(logEntry.id);
  }
}

async function handleNetworkError(details) {
  const settings = await getRetrySettings();
  const isHttp = isHttpUrl(details.url);
  const retryable =
    settings.enabled && isHttp && details.method === "GET" && isRetryableError(details.error);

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
        reason: !isHttp ? "non_http_url" : details.method !== "GET" ? "method" : "non_retryable"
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

function applyInitiatorDomains(rules, allowedHosts) {
  if (!Array.isArray(allowedHosts) || allowedHosts.length === 0) return rules;
  return rules.map((rule) => ({
    ...rule,
    condition: {
      ...rule.condition,
      initiatorDomains: allowedHosts
    }
  }));
}

function matchesAllowedHost(host, allowedHosts) {
  if (!host || !Array.isArray(allowedHosts)) return false;
  return allowedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function shouldBlockDataSaverRequest(details) {
  if (!dataSaverBlockState.enabled) return false;
  if (!details || (details.type !== "image" && details.type !== "media")) return false;
  const initiatorUrl = getInitiatorUrl(details);
  const host = getHostFromUrl(initiatorUrl);
  if (!host) return false;
  return matchesAllowedHost(host, dataSaverBlockState.allowedHosts);
}

function ensureBlockingListener() {
  if (blockingListenerReady || !supportsBlocking) return;
  blockingListenerReady = true;
  ext.webRequest.onBeforeRequest.addListener(
    (details) => {
      if (shouldBlockDataSaverRequest(details)) {
        return { cancel: true };
      }
      return undefined;
    },
    { urls: ["<all_urls>"] },
    ["blocking"]
  );
}

async function updateDataSaverRules(shouldBlock) {
  const allowedHosts = await getAllowedHosts();
  if (supportsDnr) {
    const addRules = shouldBlock && allowedHosts.length > 0
      ? applyInitiatorDomains(buildDataSaverRules(), allowedHosts)
      : [];
    await ext.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: DNR_RULE_IDS,
      addRules
    });
    return;
  }

  dataSaverBlockState = {
    enabled: shouldBlock && allowedHosts.length > 0,
    allowedHosts
  };
  if (dataSaverBlockState.enabled) {
    ensureBlockingListener();
  }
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

  await ext.action.setBadgeText({ text });
  await ext.action.setBadgeBackgroundColor({ color });
}

async function getState() {
  const stored = await ext.storage.local.get(["dataSaverEnabled", "connectivity"]);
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
  await ext.storage.local.set({ connectivity });
  await setBadge(connectivity.status);
  const extEnabled = await getExtensionEnabled();
  await updateDataSaverRules(
    extEnabled && dataSaverEnabled && connectivity.status !== "good"
  );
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
  const alarm = await ext.alarms.get(ALARM_NAME);
  if (!alarm) {
    ext.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
  }
}

function resolveTabId(message, sender) {
  const messageTabId = Number(message?.tabId);
  if (Number.isFinite(messageTabId)) return messageTabId;
  const senderTabId = Number(sender?.tab?.id);
  return Number.isFinite(senderTabId) ? senderTabId : null;
}

async function clearCacheForTab(tabId) {
  await loadCacheMeta();
  const removedUrls = [];
  const entries = Object.values(cacheEntries);

  entries.forEach((entry) => {
    const existingTabIds = Array.isArray(entry.tabIds)
      ? entry.tabIds.map((id) => Number(id)).filter((id) => Number.isFinite(id))
      : [];
    if (!existingTabIds.includes(tabId)) return;

    const nextTabIds = existingTabIds.filter((id) => id !== tabId);
    if (nextTabIds.length === 0) {
      delete cacheEntries[entry.url];
      removedUrls.push(entry.url);
      return;
    }

    cacheEntries[entry.url] = {
      ...entry,
      tabIds: nextTabIds
    };
  });

  if (removedUrls.length) {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(removedUrls.map((url) => cache.delete(url)));
  }

  scheduleCacheFlush();
}

ext.runtime.onInstalled.addListener(async () => {
  const stored = await ext.storage.local.get(["dataSaverEnabled"]);
  if (stored.dataSaverEnabled === undefined) {
    await ext.storage.local.set({ dataSaverEnabled: true });
  }

  const extEnabled = await ext.storage.local.get([EXT_ENABLED_KEY]);
  if (extEnabled[EXT_ENABLED_KEY] === undefined) {
    await ext.storage.local.set({ [EXT_ENABLED_KEY]: true });
  }

  const cacheSettings = await ext.storage.local.get([CACHE_SETTINGS_KEY]);
  if (!cacheSettings[CACHE_SETTINGS_KEY]) {
    await setCacheSettings(DEFAULT_CACHE_SETTINGS);
  }

  const retrySettings = await ext.storage.local.get([RETRY_SETTINGS_KEY]);
  if (!retrySettings[RETRY_SETTINGS_KEY]) {
    await setRetrySettings(DEFAULT_RETRY_SETTINGS);
  }

  await ensureAlarm();
  await runCheck();
});

ext.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  await runCheck();
});

ext.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;

  if (changes[RETRY_SETTINGS_KEY]) {
    cachedRetrySettings = normalizeRetrySettings(changes[RETRY_SETTINGS_KEY].newValue);
    retrySettingsLoaded = true;
  }

  if (changes[CACHE_SETTINGS_KEY]) {
    cachedCacheSettings = normalizeCacheSettings(changes[CACHE_SETTINGS_KEY].newValue);
    cachedCacheMatchers = buildCacheMatchers(cachedCacheSettings);
    cacheSettingsLoaded = true;
  }

  if (changes[SITE_PERMISSIONS_KEY]) {
    cachedSitePermissions = changes[SITE_PERMISSIONS_KEY].newValue ?? {};
    cachedAllowedHosts = computeAllowedHosts(cachedSitePermissions);
    sitePermissionsLoaded = true;
  }

  if (changes[EXT_ENABLED_KEY]) {
    cachedExtensionEnabled = changes[EXT_ENABLED_KEY].newValue ?? true;
    extensionEnabledLoaded = true;
  }
});

ext.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === ALARM_NAME) {
    await runCheck();
  }
});

ext.webRequest.onBeforeRequest.addListener(
  (details) => {
    if (details.tabId === -1) return;
    pendingRequests.set(details.requestId, {
      url: details.url,
      method: details.method,
      type: details.type,
      timeStamp: details.timeStamp,
      tabId: details.tabId
    });
  },
  { urls: ["<all_urls>"] }
);

ext.webRequest.onCompleted.addListener(
  (details) => {
    pendingRequests.delete(details.requestId);
    if (details.tabId === -1) return;
    updateTabHost(details);
    void getExtensionEnabled().then((enabled) => {
      if (!enabled) return;
      void isDetailsAllowed(details).then((allowed) => {
        if (!allowed) return;
        void addHttpLog(details);
        void maybeCacheRequest(details);
      });
    });
  },
  { urls: ["<all_urls>"] },
  ["responseHeaders"]
);

ext.webRequest.onErrorOccurred.addListener(
  (details) => {
    pendingRequests.delete(details.requestId);
    if (details.tabId === -1) return;
    updateTabHost(details);
    void getExtensionEnabled().then((enabled) => {
      if (!enabled) return;
      void isDetailsAllowed(details).then((allowed) => {
        if (!allowed) return;
        void handleNetworkError(details);
      });
    });
  },
  { urls: ["<all_urls>"] }
);

ext.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "get_status") {
    getState().then(sendResponse);
    return true;
  }

  if (message?.type === "toggle_data_saver") {
    const enabled = Boolean(message.enabled);
    ext.storage.local.set({ dataSaverEnabled: enabled }).then(async () => {
      const { connectivity } = await getState();
      const extEnabled = await getExtensionEnabled();
      await updateDataSaverRules(
        extEnabled && enabled && connectivity.status !== "good"
      );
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
      const tabId = resolveTabId(message, sender);
      const scopedHttpLogs = Number.isFinite(tabId)
        ? httpLogs.filter((item) => item.tabId === tabId)
        : httpLogs;
      const scopedErrorLogs = Number.isFinite(tabId)
        ? errorLogs.filter((item) => item.tabId === tabId)
        : errorLogs;
      const scopedPendingLogs = Number.isFinite(tabId)
        ? Array.from(pendingRequests.values()).filter((item) => item.tabId === tabId)
        : Array.from(pendingRequests.values());
      sendResponse({
        ok: true,
        pendingLogs: scopedPendingLogs,
        httpLogs: scopedHttpLogs,
        errorLogs: scopedErrorLogs,
        retrySettings,
        extensionEnabled
      });
    });
    return true;
  }

  if (message?.type === "clear_logs") {
    const tabId = resolveTabId(message, sender);
    if (Number.isFinite(tabId)) {
      httpLogs = httpLogs.filter((item) => item.tabId !== tabId);
      errorLogs = errorLogs.filter((item) => item.tabId !== tabId);
    } else {
      httpLogs = [];
      errorLogs = [];
    }
    ext.storage.local.set({ httpLogs, errorLogs }).then(() => {
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === "get_cache_state") {
    Promise.all([loadCacheMeta(), getCacheSettings(), getExtensionEnabled()]).then(
      ([_, settings, extensionEnabled]) => {
        const tabId = resolveTabId(message, sender);
        const entries = Object.values(cacheEntries)
          .filter((entry) => {
            if (!Number.isFinite(tabId)) return true;
            if (!Array.isArray(entry.tabIds)) return false;
            return entry.tabIds
              .map((id) => Number(id))
              .some((id) => Number.isFinite(id) && id === tabId);
          })
          .sort((a, b) => (b.cachedAt || "").localeCompare(a.cachedAt || ""));
        sendResponse({
          ok: true,
          cacheSettings: settings,
          cacheEntries: entries,
          extensionEnabled
        });
      }
    );
    return true;
  }

  if (message?.type === "get_dev_info") {
    const tabId = resolveTabId(message, sender);
    Promise.all([loadLogs(), loadCacheMeta(), getSitePermissions(), getCacheSettings(), getState()])
      .then(([, , permissions, cacheSettings, state]) => {
        const httpCount = Number.isFinite(tabId)
          ? httpLogs.filter((item) => item.tabId === tabId).length
          : httpLogs.length;
        const errorCount = Number.isFinite(tabId)
          ? errorLogs.filter((item) => item.tabId === tabId).length
          : errorLogs.length;

        const cacheCount = Object.values(cacheEntries).filter((entry) => {
          if (!Number.isFinite(tabId)) return true;
          if (!Array.isArray(entry.tabIds)) return false;
          return entry.tabIds
            .map((id) => Number(id))
            .some((id) => Number.isFinite(id) && id === tabId);
        }).length;

        const tabInfo = Number.isFinite(tabId) ? tabHostMap.get(tabId) : null;
        const host = tabInfo?.host || "";
        const permission = host ? permissions[host]?.enabled : undefined;

        sendResponse({
          ok: true,
          extensionId: ext.runtime.id,
          tabId,
          host,
          permission: permission === undefined ? "unknown" : permission ? "allowed" : "denied",
          cacheEnabled: Boolean(cacheSettings.enabled),
          dataSaverEnabled: Boolean(state.dataSaverEnabled),
          httpCount,
          errorCount,
          cacheCount
        });
      });
    return true;
  }

  if (message?.type === "open_extensions_page") {
    const url = isFirefox ? "about:addons" : `chrome://extensions/?id=${ext.runtime.id}`;
    ext.tabs.create({ url }).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "reload_tab") {
    const tabId = resolveTabId(message, sender);
    if (!Number.isFinite(tabId)) {
      sendResponse({ ok: false, error: "no_tab" });
      return true;
    }
    ext.tabs.reload(tabId, { bypassCache: Boolean(message.bypassCache) })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message?.type === "reload_extension") {
    ext.runtime.reload();
    return false;
  }

  if (message?.type === "set_extension_enabled") {
    const enabled = Boolean(message.enabled);
    setExtensionEnabled(enabled).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "get_site_permission") {
    const host = normalizeHost(message.host);
    getSitePermissions().then((permissions) => {
      const entry = host ? permissions[host] : null;
      const status = entry ? (entry.enabled ? "allowed" : "denied") : "unknown";
      sendResponse({ ok: true, status, host });
    });
    return true;
  }

  if (message?.type === "set_site_permission") {
    const host = normalizeHost(message.host);
    const enabled = Boolean(message.enabled);
    setSitePermission(host, enabled).then(async () => {
      const { dataSaverEnabled, connectivity } = await getState();
      const extEnabled = await getExtensionEnabled();
      await updateDataSaverRules(
        extEnabled && dataSaverEnabled && connectivity.status !== "good"
      );
      sendResponse({ ok: true });
    });
    return true;
  }

  if (message?.type === "get_page_metrics") {
    const tabId = Number(message.tabId);
    if (!Number.isFinite(tabId)) {
      sendResponse({ ok: false, error: "invalid_tab" });
      return true;
    }

    Promise.all([loadLogs(), getSitePermissions()]).then(([, permissions]) => {
      const httpItems = httpLogs.filter((item) => item.tabId === tabId);
      const errorItems = errorLogs.filter((item) => item.tabId === tabId);

      const counts = {
        total: httpItems.length + errorItems.length,
        http: httpItems.length,
        errors: errorItems.length,
        code2xx: 0,
        code3xx: 0,
        code4xx: 0,
        code5xx: 0
      };

      httpItems.forEach((item) => {
        const code = Number(item.statusCode);
        if (!Number.isFinite(code)) return;
        if (code >= 200 && code < 300) counts.code2xx += 1;
        else if (code >= 300 && code < 400) counts.code3xx += 1;
        else if (code >= 400 && code < 500) counts.code4xx += 1;
        else if (code >= 500) counts.code5xx += 1;
      });

      const lastActivity = [...httpItems, ...errorItems].reduce((latest, item) => {
        const ts = Number(item.timeStamp);
        return Number.isFinite(ts) && ts > latest ? ts : latest;
      }, 0);

      const lastError = errorItems.length
        ? errorItems[errorItems.length - 1].error
        : "";

      const tabInfo = tabHostMap.get(tabId);
      const host = tabInfo?.host || "";
      const status = host ? permissions[host]?.enabled : undefined;

      sendResponse({
        ok: true,
        host,
        permission: status === undefined ? "unknown" : status ? "allowed" : "denied",
        counts,
        lastActivity: lastActivity || null,
        lastError
      });
    });
    return true;
  }

  if (message?.type === "set_cache_settings") {
    const settings = normalizeCacheSettings(message.settings);
    setCacheSettings(settings)
      .then((normalized) => {
        const matchers = cachedCacheMatchers;
        return purgeExcludedCache(normalized, matchers)
          .then(() => purgeCacheForSettings(normalized, matchers));
      })
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "set_retry_settings") {
    const settings = normalizeRetrySettings(message.settings);
    setRetrySettings(settings).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "clear_cache") {
    const tabId = resolveTabId(message, sender);
    if (Number.isFinite(tabId)) {
      clearCacheForTab(tabId).then(() => sendResponse({ ok: true }));
      return true;
    }

    caches
      .delete(CACHE_NAME)
      .then(() => {
        cacheEntries = {};
        return ext.storage.local.set({ [CACHE_ENTRIES_KEY]: {} });
      })
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  return false;
});
