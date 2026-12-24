// Browser side of the test harness: a fake `chrome.*` extension API for one page.
// The Chromium available in CI/sandbox is chrome-headless-shell, which cannot load extensions, so the
// harness runs each extension context (service worker, offscreen document, side panel, popup, options,
// content script) as an ordinary page and routes chrome.runtime / chrome.tabs messaging, storage and the
// other APIs the extension uses through the Node hub (tests/e2e/harness/hub.mjs) via window.__hub.
// Injected with addInitScript, so it runs before the extension's own code.
(() => {
  const cfg = window.__HARNESS__;
  if (!cfg || window.chrome?.__harness) return;
  const hub = (op, payload) => window.__hub(op, payload === undefined ? null : JSON.parse(JSON.stringify(payload)));

  function event() {
    const ls = new Set();
    return {
      addListener: (f) => ls.add(f),
      removeListener: (f) => ls.delete(f),
      hasListener: (f) => ls.has(f),
      _fire: (...args) => [...ls].map((f) => f(...args)),
      _listeners: ls,
    };
  }

  const onMessage = event();
  const onChanged = event();
  const tabsOnRemoved = event();
  const tabsOnUpdated = event();
  const tabsOnActivated = event();

  // hub -> page: deliver a runtime message, resolve with the first sendResponse
  window.__deliver = (msg, sender) =>
    new Promise((resolve) => {
      let done = false;
      let pending = false;
      const respond = (value) => {
        if (done) return;
        done = true;
        resolve({ responded: true, value: value === undefined ? null : JSON.parse(JSON.stringify(value)) });
      };
      for (const l of onMessage._listeners) {
        let r;
        try {
          r = l(msg, sender, respond);
        } catch (e) {
          console.error("listener error", e);
        }
        if (r === true) pending = true;
      }
      if (!done && !pending) resolve({ responded: false });
    });
  window.__storageChanged = (changes, area) => onChanged._fire(changes, area);
  window.__tabEvent = (kind, ...args) => ({ removed: tabsOnRemoved, updated: tabsOnUpdated, activated: tabsOnActivated })[kind]._fire(...args);

  function area(name) {
    return {
      get: (keys) => hub("storage.get", { area: name, keys: keys ?? null }),
      set: (items) => hub("storage.set", { area: name, items }),
      remove: (keys) => hub("storage.remove", { area: name, keys }),
      clear: () => hub("storage.clear", { area: name }),
      setAccessLevel: async () => undefined,
    };
  }

  const noopEvent = event();
  let lastError;

  // chrome.runtime.connectNative: the hub plays the Lumi app's native messaging host (one reply, then exit)
  function connectNative(name) {
    const onMsg = event();
    const onDisc = event();
    let connected = true;
    const disconnect = (error) => {
      if (!connected) return;
      connected = false;
      lastError = error ? { message: error } : undefined;
      try {
        onDisc._fire({ name });
      } finally {
        lastError = undefined;
      }
    };
    return {
      name,
      onMessage: onMsg,
      onDisconnect: onDisc,
      disconnect: () => (connected = false),
      postMessage: (msg) => {
        void hub("native.send", { name, msg }).then((r) => {
          if (!connected) return;
          if (r && r.error) return disconnect(r.error);
          if (r && "reply" in r) onMsg._fire(r.reply, { name });
          disconnect("Native host has exited.");
        });
      },
    };
  }

  const chrome = {
    __harness: true,
    runtime: {
      id: cfg.extensionId,
      getURL: (p) => `${cfg.base}/${String(p).replace(/^\//, "")}`,
      sendMessage: (msg) => hub("runtime.sendMessage", msg),
      onMessage,
      onInstalled: event(),
      onStartup: event(),
      getContexts: (filter) => hub("runtime.getContexts", filter),
      openOptionsPage: () => hub("runtime.openOptionsPage"),
      ContextType: { OFFSCREEN_DOCUMENT: "OFFSCREEN_DOCUMENT" },
      connectNative,
      get lastError() {
        return lastError;
      },
    },
    storage: { local: area("local"), session: area("session"), sync: area("sync"), onChanged },
    tabs: {
      query: (q) => hub("tabs.query", q ?? {}),
      get: (id) => hub("tabs.get", id),
      create: (props) => hub("tabs.create", props),
      update: (id, props) => hub("tabs.update", { id, props }),
      captureVisibleTab: (windowId, opts) => hub("tabs.captureVisibleTab", { windowId, opts: opts ?? {} }),
      sendMessage: (tabId, msg) => hub("tabs.sendMessage", { tabId, msg }),
      onRemoved: tabsOnRemoved,
      onUpdated: tabsOnUpdated,
      onActivated: tabsOnActivated,
    },
    action: {
      setBadgeText: (d) => hub("action.setBadgeText", d),
      setBadgeBackgroundColor: (d) => hub("action.setBadgeBackgroundColor", d),
      setBadgeTextColor: (d) => hub("action.setBadgeTextColor", d),
      getBadgeText: (d) => hub("action.getBadgeText", d),
    },
    offscreen: {
      createDocument: (p) => hub("offscreen.createDocument", p),
      closeDocument: () => hub("offscreen.closeDocument"),
      Reason: { USER_MEDIA: "USER_MEDIA" },
    },
    tabCapture: {
      getMediaStreamId: () => Promise.reject(new Error("tabCapture is not available in the test harness")),
    },
    scripting: {
      executeScript: (d) => hub("scripting.executeScript", d),
      registerContentScripts: (s) => hub("scripting.registerContentScripts", s),
      unregisterContentScripts: (f) => hub("scripting.unregisterContentScripts", f),
      getRegisteredContentScripts: (f) => hub("scripting.getRegisteredContentScripts", f),
    },
    permissions: {
      contains: async () => true,
      request: async () => true,
    },
    sidePanel: {
      setPanelBehavior: async () => undefined,
      open: (o) => hub("sidePanel.open", o),
    },
    windows: { getCurrent: async () => ({ id: 1 }) },
    _noop: noopEvent,
  };
  Object.defineProperty(window, "chrome", { value: chrome, configurable: true, writable: true });
})();
