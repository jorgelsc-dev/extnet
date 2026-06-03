(() => {
  const ext = globalThis.browser ?? globalThis.chrome;
  const hasBrowserPromise = Boolean(globalThis.browser);
  const SITE_SETTINGS_KEY = "extnet_site_settings";
  const CHANNEL = "extnet-network-guard";
  const host = (() => {
    try {
      return String(location.hostname || "").trim().toLowerCase();
    } catch {
      return "";
    }
  })();

  if (!host || !/^https?:$/i.test(location.protocol)) return;

  let hookInjected = false;
  let currentEnabled = false;

  function storageGet(keys) {
    if (hasBrowserPromise) return ext.storage.local.get(keys);
    return new Promise((resolve) => ext.storage.local.get(keys, resolve));
  }

  function injectHook() {
    if (hookInjected) return Promise.resolve(true);

    return new Promise((resolve) => {
      const script = document.createElement("script");
      script.src = ext.runtime.getURL("page-hook.js");
      script.async = false;
      script.onload = () => {
        hookInjected = true;
        script.remove();
        window.postMessage({ source: CHANNEL, type: "set-state", enabled: currentEnabled }, "*");
        resolve(true);
      };
      script.onerror = () => {
        script.remove();
        resolve(false);
      };

      const target = document.documentElement || document.head || document.body;
      if (target) {
        target.appendChild(script);
        return;
      }

      document.addEventListener(
        "DOMContentLoaded",
        () => {
          const nextTarget = document.documentElement || document.head || document.body;
          if (!nextTarget) {
            script.remove();
            resolve(false);
            return;
          }
          nextTarget.appendChild(script);
        },
        { once: true }
      );
    });
  }

  async function syncState() {
    const stored = await storageGet([SITE_SETTINGS_KEY]);
    const settings = stored?.[SITE_SETTINGS_KEY] || {};
    currentEnabled = Boolean(settings[host]);

    if (currentEnabled) {
      await injectHook();
      window.postMessage({ source: CHANNEL, type: "set-state", enabled: true }, "*");
      return;
    }

    if (hookInjected) {
      window.postMessage({ source: CHANNEL, type: "set-state", enabled: false }, "*");
    }
  }

  ext.storage.onChanged?.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[SITE_SETTINGS_KEY]) return;
    const next = changes[SITE_SETTINGS_KEY].newValue || {};
    currentEnabled = Boolean(next[host]);

    if (currentEnabled) {
      void injectHook().then(() => {
        window.postMessage({ source: CHANNEL, type: "set-state", enabled: true }, "*");
      });
      return;
    }

    if (hookInjected) {
      window.postMessage({ source: CHANNEL, type: "set-state", enabled: false }, "*");
    }
  });

  syncState().catch(() => {});
})();
