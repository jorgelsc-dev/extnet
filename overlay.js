(() => {
  if (document.getElementById("extnet-overlay-host")) return;

  const host = document.createElement("div");
  host.id = "extnet-overlay-host";
  const shadow = host.attachShadow({ mode: "open" });

  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
      }

      * {
        box-sizing: border-box;
      }

      .wrap {
        position: fixed;
        bottom: 20px;
        right: 20px;
        z-index: 2147483647;
        font-family: "Space Grotesk", "Trebuchet MS", "Verdana", sans-serif;
      }

      .fab {
        border: none;
        border-radius: 999px;
        padding: 10px 16px;
        font-size: 13px;
        font-weight: 600;
        letter-spacing: 0.02em;
        cursor: pointer;
        color: #0f172a;
        background: linear-gradient(135deg, #facc15, #f97316);
        box-shadow: 0 10px 20px rgba(15, 23, 42, 0.25);
        transition: transform 0.2s ease, box-shadow 0.2s ease;
      }

      .fab:hover {
        transform: translateY(-2px);
        box-shadow: 0 14px 28px rgba(15, 23, 42, 0.3);
      }

      .drawer {
        position: fixed;
        bottom: 20px;
        right: 20px;
        width: 420px;
        height: min(70vh, 680px);
        background: rgba(255, 255, 255, 0.94);
        border-radius: 18px;
        border: 1px solid rgba(15, 23, 42, 0.08);
        box-shadow: 0 24px 48px rgba(15, 23, 42, 0.2);
        backdrop-filter: blur(18px);
        padding: 16px;
        display: none;
        flex-direction: column;
        gap: 12px;
        overflow: hidden;
      }

      .drawer.open {
        display: flex;
        animation: slideIn 0.18s ease;
      }

      @keyframes slideIn {
        from {
          transform: translateX(20px);
          opacity: 0;
        }
        to {
          transform: translateX(0);
          opacity: 1;
        }
      }

      .header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }

      .title {
        margin: 0;
        font-size: 16px;
        font-weight: 600;
        color: #0f172a;
      }

      .close {
        border: none;
        background: #e2e8f0;
        color: #0f172a;
        width: 28px;
        height: 28px;
        border-radius: 50%;
        cursor: pointer;
        font-weight: 700;
      }

      .tabs {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }

      .disabled-note {
        margin: 0;
        font-size: 12px;
        color: #b45309;
        background: #fef3c7;
        padding: 8px 10px;
        border-radius: 10px;
        display: none;
      }

      .drawer.disabled .disabled-note {
        display: block;
      }

      .drawer.disabled .tabs,
      .drawer.disabled .panel {
        opacity: 0.5;
        pointer-events: none;
      }

      .tab {
        border: none;
        background: #e2e8f0;
        color: #0f172a;
        padding: 8px;
        border-radius: 12px;
        font-weight: 600;
        cursor: pointer;
      }

      .tab.active {
        background: #0f172a;
        color: #f8fafc;
      }

      .panel {
        flex: 1;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      .panel.hidden {
        display: none;
      }

      .filters {
        display: grid;
        grid-template-columns: 1fr 110px;
        gap: 8px;
      }

      .filters-wide {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
      }

      .retry-controls {
        display: grid;
        grid-template-columns: 1fr 110px;
        gap: 8px;
        align-items: center;
      }

      .filters input,
      .filters select,
      .filters-wide input,
      .filters-wide select,
      .retry-controls select {
        border: 1px solid #e2e8f0;
        border-radius: 10px;
        padding: 8px 10px;
        font-size: 12px;
      }

      .actions {
        display: flex;
        gap: 8px;
      }

      .btn {
        border: none;
        border-radius: 10px;
        padding: 8px 10px;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        background: #e2e8f0;
        color: #0f172a;
      }

      .btn.primary {
        background: #0f172a;
        color: #f8fafc;
      }

      .list {
        overflow: auto;
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding-right: 4px;
      }

      .section-title {
        margin: 0;
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: #64748b;
      }

      .row {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        padding: 10px;
        border-radius: 12px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
      }

      .row .url {
        font-size: 12px;
        font-weight: 600;
        color: #0f172a;
        word-break: break-all;
      }

      .row .meta {
        font-size: 11px;
        color: #64748b;
      }

      .badge {
        align-self: start;
        padding: 4px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
      }

      .badge.code-2xx { background: #dcfce7; color: #166534; }
      .badge.code-3xx { background: #e0f2fe; color: #0c4a6e; }
      .badge.code-4xx { background: #fee2e2; color: #7f1d1d; }
      .badge.code-5xx { background: #fff7ed; color: #9a3412; }
      .badge.error { background: #0f172a; color: #f8fafc; }

      .switch {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: 12px;
      }

      .switch input {
        display: none;
      }

      .slider {
        width: 40px;
        height: 22px;
        border-radius: 999px;
        background: #cbd5f5;
        position: relative;
        transition: background 0.2s ease;
      }

      .slider::after {
        content: "";
        width: 18px;
        height: 18px;
        border-radius: 50%;
        background: #fff;
        position: absolute;
        top: 2px;
        left: 2px;
        transition: transform 0.2s ease;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.3);
      }

      .switch input:checked + .slider {
        background: #22c55e;
      }

      .switch input:checked + .slider::after {
        transform: translateX(18px);
      }

      .chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }

      .chip {
        border: 1px solid #e2e8f0;
        background: #fff;
        color: #0f172a;
        border-radius: 999px;
        padding: 4px 10px;
        font-size: 11px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }

      .chip input {
        margin: 0;
      }

      .empty {
        font-size: 12px;
        color: #94a3b8;
      }

      @media (max-width: 520px) {
        .drawer {
          width: calc(100vw - 24px);
          right: 12px;
          left: 12px;
        }
      }
    </style>

    <div class="wrap">
      <button class="fab" id="toggleBtn">Conexión</button>

      <aside class="drawer" id="drawer">
        <div class="header">
          <h2 class="title">Centro de red</h2>
          <button class="close" id="closeBtn">×</button>
        </div>

        <label class="switch">
          <input type="checkbox" id="extensionEnabled" />
          <span class="slider"></span>
          <span>Extensión activa</span>
        </label>
        <p class="disabled-note" id="disabledNote">Extensión desactivada. Actívala para ver requests y cache.</p>

        <div class="tabs">
          <button class="tab active" data-tab="requests">Requests</button>
          <button class="tab" data-tab="cache">Cache</button>
        </div>

        <section class="panel" id="panel-requests">
          <div class="filters">
            <input id="searchInput" placeholder="Buscar URL" />
            <select id="statusFilter">
              <option value="all">Todos</option>
              <option value="2xx">2xx</option>
              <option value="3xx">3xx</option>
              <option value="4xx">4xx</option>
              <option value="5xx">5xx</option>
            </select>
          </div>
          <div class="retry-controls">
            <label class="switch">
              <input type="checkbox" id="retryEnabled" />
              <span class="slider"></span>
              <span>Reintentos de red</span>
            </label>
            <select id="retryCount"></select>
          </div>
          <div class="actions">
            <button class="btn primary" id="refreshBtn">Actualizar</button>
            <button class="btn" id="clearBtn">Limpiar</button>
          </div>
          <div class="list" id="requestList"></div>
        </section>

        <section class="panel hidden" id="panel-cache">
          <label class="switch">
            <input type="checkbox" id="cacheEnabled" />
            <span class="slider"></span>
            <span>Activar cache inteligente</span>
          </label>
          <div class="chips" id="extChips"></div>
          <div class="filters-wide">
            <input id="cacheSearch" placeholder="Buscar en cache" />
            <select id="cacheExtFilter"></select>
          </div>
          <div class="actions">
            <button class="btn primary" id="refreshCache">Actualizar</button>
            <button class="btn" id="clearCache">Vaciar</button>
          </div>
          <div class="list" id="cacheList"></div>
        </section>
      </aside>
    </div>
  `;

  document.documentElement.appendChild(host);

  const toggleBtn = shadow.getElementById("toggleBtn");
  const drawer = shadow.getElementById("drawer");
  const closeBtn = shadow.getElementById("closeBtn");
  const extensionEnabled = shadow.getElementById("extensionEnabled");
  const disabledNote = shadow.getElementById("disabledNote");
  const tabs = shadow.querySelectorAll(".tab");
  const panelRequests = shadow.getElementById("panel-requests");
  const panelCache = shadow.getElementById("panel-cache");

  const searchInput = shadow.getElementById("searchInput");
  const statusFilter = shadow.getElementById("statusFilter");
  const retryEnabled = shadow.getElementById("retryEnabled");
  const retryCount = shadow.getElementById("retryCount");
  const refreshBtn = shadow.getElementById("refreshBtn");
  const clearBtn = shadow.getElementById("clearBtn");
  const requestList = shadow.getElementById("requestList");

  const cacheEnabled = shadow.getElementById("cacheEnabled");
  const extChips = shadow.getElementById("extChips");
  const cacheSearch = shadow.getElementById("cacheSearch");
  const cacheExtFilter = shadow.getElementById("cacheExtFilter");
  const refreshCache = shadow.getElementById("refreshCache");
  const clearCache = shadow.getElementById("clearCache");
  const cacheList = shadow.getElementById("cacheList");

  const CACHE_EXTENSION_OPTIONS = ["js", "css", "html", "json", "png", "jpg", "svg", "webp"];

  const state = {
    httpLogs: [],
    errorLogs: [],
    retrySettings: { enabled: false, maxRetries: 5, baseDelayMs: 800 },
    cacheSettings: { enabled: false, extensions: ["js", "css", "html"] },
    cacheEntries: [],
    extensionEnabled: true
  };

  function toggleDrawer(open) {
    drawer.classList.toggle("open", open);
    if (open) {
      refreshAll();
    }
  }

  toggleBtn.addEventListener("click", () => toggleDrawer(!drawer.classList.contains("open")));
  closeBtn.addEventListener("click", () => toggleDrawer(false));

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      tabs.forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const target = tab.dataset.tab;
      panelRequests.classList.toggle("hidden", target !== "requests");
      panelCache.classList.toggle("hidden", target !== "cache");
    });
  });

  function formatTime(ts) {
    if (!ts) return "";
    return new Date(ts).toLocaleTimeString("es-ES");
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

  function renderRequests() {
    const query = searchInput.value.toLowerCase();
    const statusFilterValue = statusFilter.value;

    const httpItems = state.httpLogs.filter((item) => {
      const matchesQuery = item.url.toLowerCase().includes(query);
      const bucket = statusBucket(item.statusCode);
      const matchesStatus = statusFilterValue === "all" || bucket === statusFilterValue;
      return matchesQuery && matchesStatus;
    });

    const errorItems = state.errorLogs.filter((item) =>
      item.url.toLowerCase().includes(query)
    );

    const httpMarkup = httpItems
      .slice(-120)
      .reverse()
      .map((item) => {
        const bucket = statusBucket(item.statusCode);
        const safeUrl = escapeHtml(item.url);
        return `
          <div class="row">
            <div>
              <div class="url">${safeUrl}</div>
              <div class="meta">${escapeHtml(item.method)} • ${escapeHtml(item.type)} • ${formatTime(item.timeStamp)}</div>
            </div>
            <span class="badge code-${bucket}">${item.statusCode}</span>
          </div>
        `;
      })
      .join("");

    const errorMarkup = errorItems
      .slice(-120)
      .reverse()
      .map((item) => {
        const safeUrl = escapeHtml(item.url);
        const retryText = formatRetry(item.retry);
        const metaParts = [
          escapeHtml(item.method),
          escapeHtml(item.error),
          formatTime(item.timeStamp)
        ];
        if (retryText) metaParts.push(retryText);
        return `
          <div class="row">
            <div>
              <div class="url">${safeUrl}</div>
              <div class="meta">${metaParts.join(" • ")}</div>
            </div>
            <span class="badge error">ERR</span>
          </div>
        `;
      })
      .join("");

    requestList.innerHTML = `
      <h3 class="section-title">HTTP (${httpItems.length})</h3>
      ${httpMarkup || '<div class="empty">Sin respuestas HTTP.</div>'}
      <h3 class="section-title">Errores (${errorItems.length})</h3>
      ${errorMarkup || '<div class="empty">Sin errores registrados.</div>'}
    `;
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
    drawer.classList.toggle("disabled", !state.extensionEnabled);
    disabledNote.textContent = state.extensionEnabled
      ? ""
      : "Extensión desactivada. Actívala para ver requests y cache.";
  }

  function renderCache() {
    cacheEnabled.checked = state.cacheSettings.enabled;
    const selected = state.cacheSettings.extensions;

    const previousFilter = cacheExtFilter.value || "all";

    extChips.innerHTML = CACHE_EXTENSION_OPTIONS
      .map(
        (ext) => `
          <label class="chip">
            <input type="checkbox" data-ext="${ext}" ${selected.includes(ext) ? "checked" : ""} />
            .${ext}
          </label>
        `
      )
      .join("");

    const filterOptions = ["all", ...CACHE_EXTENSION_OPTIONS];
    cacheExtFilter.innerHTML = filterOptions
      .map((ext) => `
        <option value="${ext}">${ext === "all" ? "Todos" : "." + ext}</option>
      `)
      .join("");

    cacheExtFilter.value = filterOptions.includes(previousFilter) ? previousFilter : "all";

    const query = cacheSearch.value.toLowerCase();
    const extFilter = cacheExtFilter.value || "all";

    const items = state.cacheEntries.filter((item) => {
      const matchesQuery = item.url.toLowerCase().includes(query);
      let extension = "";
      try {
        const pathname = new URL(item.url).pathname;
        const parts = pathname.split(".");
        extension = parts.length > 1 ? parts.pop().toLowerCase() : "";
      } catch (error) {
        extension = "";
      }
      const matchesExt = extFilter === "all" || extension === extFilter;
      return matchesQuery && matchesExt;
    });

    const cacheMarkup = items
      .slice(0, 200)
      .map((item) => {
        const statusText = item.status ? `HTTP ${item.status}` : "Guardado";
        const timeText = item.cachedAt
          ? new Date(item.cachedAt).toLocaleString("es-ES")
          : "Sin fecha";
        const safeUrl = escapeHtml(item.url);
        return `
          <div class="row">
            <div>
              <div class="url">${safeUrl}</div>
              <div class="meta">${statusText} • ${timeText}</div>
            </div>
            <span class="badge code-2xx">CACHE</span>
          </div>
        `;
      })
      .join("");

    cacheList.innerHTML = cacheMarkup || '<div class="empty">No hay recursos cacheados.</div>';

    extChips.querySelectorAll("input[data-ext]").forEach((input) => {
      input.addEventListener("change", () => {
        const updated = Array.from(extChips.querySelectorAll("input[data-ext]"))
          .filter((node) => node.checked)
          .map((node) => node.dataset.ext);
        updateCacheSettings({ extensions: updated });
      });
    });
  }

  async function refreshLogs() {
    const response = await chrome.runtime.sendMessage({ type: "get_logs" });
    if (response?.ok) {
      state.httpLogs = response.httpLogs || [];
      state.errorLogs = response.errorLogs || [];
      state.retrySettings = response.retrySettings || state.retrySettings;
      state.extensionEnabled =
        typeof response.extensionEnabled === "boolean"
          ? response.extensionEnabled
          : state.extensionEnabled;
      renderRequests();
      renderRetrySettings();
      renderExtensionEnabled();
    }
  }

  async function refreshCacheState() {
    const response = await chrome.runtime.sendMessage({ type: "get_cache_state" });
    if (response?.ok) {
      state.cacheSettings = response.cacheSettings || state.cacheSettings;
      state.cacheEntries = response.cacheEntries || [];
      state.extensionEnabled =
        typeof response.extensionEnabled === "boolean"
          ? response.extensionEnabled
          : state.extensionEnabled;
      renderCache();
      renderExtensionEnabled();
    }
  }

  async function refreshAll() {
    await refreshLogs();
    await refreshCacheState();
  }

  async function updateCacheSettings(partial) {
    const settings = {
      ...state.cacheSettings,
      ...partial
    };
    state.cacheSettings = settings;
    await chrome.runtime.sendMessage({ type: "set_cache_settings", settings });
    await refreshCacheState();
  }

  async function updateExtensionEnabled(enabled) {
    state.extensionEnabled = enabled;
    renderExtensionEnabled();
    await chrome.runtime.sendMessage({ type: "set_extension_enabled", enabled });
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
    await chrome.runtime.sendMessage({ type: "set_retry_settings", settings });
    renderRetrySettings();
  }

  searchInput.addEventListener("input", renderRequests);
  statusFilter.addEventListener("change", renderRequests);
  refreshBtn.addEventListener("click", refreshLogs);
  clearBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "clear_logs" });
    state.httpLogs = [];
    state.errorLogs = [];
    renderRequests();
  });
  extensionEnabled.addEventListener("change", (event) => {
    updateExtensionEnabled(event.target.checked);
  });
  retryEnabled.addEventListener("change", (event) => {
    updateRetrySettings({ enabled: event.target.checked });
  });
  retryCount.addEventListener("change", (event) => {
    updateRetrySettings({ maxRetries: Number(event.target.value) });
  });

  cacheSearch.addEventListener("input", renderCache);
  cacheExtFilter.addEventListener("change", renderCache);
  refreshCache.addEventListener("click", refreshCacheState);
  clearCache.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "clear_cache" });
    state.cacheEntries = [];
    renderCache();
  });
  cacheEnabled.addEventListener("change", (event) => {
    updateCacheSettings({ enabled: event.target.checked });
  });
})();
