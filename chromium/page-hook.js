(() => {
  const CHANNEL = "extnet-network-guard";
  if (window.__extnetNetworkGuardInstalled) return;
  window.__extnetNetworkGuardInstalled = true;

  const nativeFetch = window.fetch.bind(window);
  const NativeXMLHttpRequest = window.XMLHttpRequest;

  let enabled = false;
  let patched = false;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function delayForAttempt(attempt) {
    const base = Math.min(300 * 2 ** attempt, 4000);
    return base + Math.floor(Math.random() * 120);
  }

  function isUserAbort(error) {
    const text = `${error?.name || ""} ${error?.message || error || ""}`.toLowerCase();
    return text.includes("abort") && !text.includes("timeout");
  }

  function looksNetworkRetryable(error) {
    const text = `${error?.name || ""} ${error?.message || error || ""}`.toLowerCase();
    if (!text) return true;
    if (text.includes("abort") && !text.includes("timeout")) return false;
    if (text.includes("securityerror")) return false;
    return (
      text.includes("failed to fetch") ||
      text.includes("networkerror") ||
      text.includes("load failed") ||
      text.includes("timeout") ||
      text.includes("timed out") ||
      text.includes("net::") ||
      text.includes("connection") ||
      text.includes("dns") ||
      text.includes("unreachable")
    );
  }

  function patchFetch() {
    if (window.fetch === fetchWithRetry) return;
    window.fetch = fetchWithRetry;
  }

  function restoreFetch() {
    if (window.fetch === nativeFetch) return;
    window.fetch = nativeFetch;
  }

  function patchXhr() {
    if (window.XMLHttpRequest === RetriableXMLHttpRequest) return;
    window.XMLHttpRequest = RetriableXMLHttpRequest;
  }

  function restoreXhr() {
    if (window.XMLHttpRequest === NativeXMLHttpRequest) return;
    window.XMLHttpRequest = NativeXMLHttpRequest;
  }

  function applyState(nextEnabled) {
    enabled = Boolean(nextEnabled);
    if (enabled) {
      if (!patched) {
        patchFetch();
        patchXhr();
        patched = true;
      }
      return;
    }

    if (patched) {
      restoreFetch();
      restoreXhr();
      patched = false;
    }
  }

  async function fetchWithRetry(input, init) {
    if (!enabled) return nativeFetch(input, init);

    const request = new Request(input, init);
    let attempt = 0;

    while (true) {
      if (request.signal?.aborted) {
        throw request.signal.reason || new DOMException("Aborted", "AbortError");
      }

      try {
        return await nativeFetch(request.clone());
      } catch (error) {
        if (!enabled || isUserAbort(error) || !looksNetworkRetryable(error)) {
          throw error;
        }
        attempt += 1;
        await sleep(delayForAttempt(attempt));
      }
    }
  }

  class RetriableXMLHttpRequest extends EventTarget {
    constructor() {
      super();
      this.readyState = 0;
      this.response = null;
      this.responseText = "";
      this.responseURL = "";
      this.responseType = "";
      this.status = 0;
      this.statusText = "";
      this.timeout = 0;
      this.withCredentials = false;
      this.upload = new EventTarget();
      this.onreadystatechange = null;
      this.onloadstart = null;
      this.onprogress = null;
      this.onabort = null;
      this.onerror = null;
      this.onload = null;
      this.ontimeout = null;
      this.onloadend = null;
      this._headers = new Map();
      this._responseHeaders = new Map();
      this._method = "GET";
      this._url = "";
      this._body = null;
      this._controller = null;
      this._timeoutId = null;
      this._aborted = false;
      this._timedOut = false;
    }

    open(method, url, async = true) {
      if (async === false) {
        throw new DOMException("Synchronous XMLHttpRequest is not supported", "NotSupportedError");
      }

      this._method = String(method || "GET").toUpperCase();
      this._url = new URL(String(url || ""), location.href).href;
      this._body = null;
      this._headers.clear();
      this._responseHeaders.clear();
      this._controller = null;
      this._aborted = false;
      this._timedOut = false;
      this.response = null;
      this.responseText = "";
      this.responseURL = "";
      this.status = 0;
      this.statusText = "";
      this._setReadyState(1);
    }

    setRequestHeader(name, value) {
      if (this.readyState !== 1) {
        throw new DOMException("InvalidStateError", "InvalidStateError");
      }

      this._headers.set(String(name).toLowerCase(), String(value));
    }

    getResponseHeader(name) {
      return this._responseHeaders.get(String(name).toLowerCase()) || null;
    }

    getAllResponseHeaders() {
      return [...this._responseHeaders.entries()]
        .map(([key, value]) => `${key}: ${value}`)
        .join("\r\n");
    }

    overrideMimeType() {}

    abort() {
      if (this.readyState === 0 || this.readyState === 4) return;
      this._aborted = true;
      this._clearTimer();
      this._controller?.abort();
      this.status = 0;
      this.statusText = "";
      this.response = null;
      this.responseText = "";
      this._setReadyState(4);
      this._emit("abort");
      this._emit("loadend");
    }

    send(body = null) {
      if (this.readyState !== 1) {
        throw new DOMException("InvalidStateError", "InvalidStateError");
      }

      this._body = body;
      this._emit("loadstart");
      void this._perform();
    }

    addEventListener(type, listener, options) {
      return EventTarget.prototype.addEventListener.call(this, type, listener, options);
    }

    removeEventListener(type, listener, options) {
      return EventTarget.prototype.removeEventListener.call(this, type, listener, options);
    }

    dispatchEvent(event) {
      return EventTarget.prototype.dispatchEvent.call(this, event);
    }

    _emit(type) {
      const handler = this[`on${type}`];
      const event = new Event(type);
      if (typeof handler === "function") {
        try {
          handler.call(this, event);
        } catch (error) {
          console.error(error);
        }
      }
      this.dispatchEvent(event);
    }

    _setReadyState(value) {
      this.readyState = value;
      this._emit("readystatechange");
    }

    _clearTimer() {
      if (this._timeoutId) {
        clearTimeout(this._timeoutId);
        this._timeoutId = null;
      }
    }

    _startTimer() {
      this._clearTimer();
      if (!Number.isFinite(this.timeout) || this.timeout <= 0) return;
      this._timeoutId = setTimeout(() => {
        this._timedOut = true;
        this._controller?.abort();
      }, this.timeout);
    }

    _buildRequest(signal) {
      const headers = new Headers();
      for (const [name, value] of this._headers.entries()) {
        headers.set(name, value);
      }

      const target = new URL(this._url);
      const sameOrigin = target.origin === location.origin;

      const init = {
        method: this._method,
        headers,
        credentials: this.withCredentials ? "include" : "same-origin",
        mode: sameOrigin ? "same-origin" : "cors",
        signal
      };

      if (!["GET", "HEAD"].includes(this._method) && this._body !== null && this._body !== undefined) {
        init.body = this._body;
      }

      return new Request(target.href, init);
    }

    async _perform() {
      let attempt = 0;

      while (!this._aborted) {
        this._controller = new AbortController();
        this._timedOut = false;
        this._startTimer();

        try {
          const response = await nativeFetch(this._buildRequest(this._controller.signal));
          if (this._aborted) return;
          await this._consumeResponse(response);
          return;
        } catch (error) {
          if (this._aborted) return;

          if (this._timedOut) {
            attempt += 1;
            await sleep(delayForAttempt(attempt));
            continue;
          }

          if (isUserAbort(error) || !looksNetworkRetryable(error)) {
            this._fail(error);
            return;
          }

          attempt += 1;
          await sleep(delayForAttempt(attempt));
        } finally {
          this._clearTimer();
        }
      }
    }

    async _consumeResponse(response) {
      this.status = response.status;
      this.statusText = response.statusText;
      this.responseURL = response.url;
      this._responseHeaders = new Map();
      for (const [key, value] of response.headers.entries()) {
        this._responseHeaders.set(key.toLowerCase(), value);
      }

      this._setReadyState(2);

      let rawText = "";
      let finalResponse = null;

      if (this.responseType === "arraybuffer") {
        finalResponse = await response.arrayBuffer();
      } else if (this.responseType === "blob") {
        finalResponse = await response.blob();
      } else {
        rawText = await response.text();
        if (this.responseType === "json") {
          try {
            finalResponse = JSON.parse(rawText);
          } catch {
            finalResponse = null;
          }
        } else if (this.responseType === "document") {
          finalResponse = new DOMParser().parseFromString(rawText, "text/html");
        } else {
          finalResponse = rawText;
        }
      }

      if (this._aborted) return;

      this.responseText = rawText;
      this.response = finalResponse;
      this._setReadyState(4);
      this._emit("load");
      this._emit("loadend");
    }

    _fail(error) {
      this.status = 0;
      this.statusText = "";
      this.response = null;
      this.responseText = "";
      this._setReadyState(4);
      this._emit("error");
      this._emit("loadend");
      console.error("ExtNet XHR failed", error);
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    if (event.data?.source !== CHANNEL) return;
    if (event.data?.type !== "set-state") return;
    applyState(Boolean(event.data.enabled));
  });
})();
