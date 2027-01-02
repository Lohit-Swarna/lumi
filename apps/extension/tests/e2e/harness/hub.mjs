// Node side of the test harness: routes the fake chrome.* API calls of every page (see chromeShim.js)
// and plays the role of the browser's extension system: runtime/tabs messaging, storage areas with
// onChanged events, the offscreen document, badges, registered content scripts.
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const SHIM = readFileSync(resolve(here, "chromeShim.js"), "utf8");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

/** Serve the built extension directory at the root of its own origin (stands in for chrome-extension://id/). */
export async function serveExtension(dist) {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/__sw.html") {
      res.writeHead(200, { "Content-Type": MIME[".html"] });
      res.end('<!doctype html><title>service worker</title><script type="module" src="/background.js"></script>');
      return;
    }
    // A full Chromium asks every http page for /favicon.ico; chrome-extension:// pages never do.
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    const file = join(dist, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) {
      console.log(`  [extension files] not found: ${url.pathname}`);
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[extname(file)] || "application/octet-stream", "Access-Control-Allow-Origin": "*" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((r) => server.close(() => r())) };
}

function globToRegExp(glob) {
  return new RegExp("^" + glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
}

export class Hub {
  constructor(context, { base, extensionId = "meetmindtestextensionid" }) {
    this.context = context;
    this.base = base;
    this.extensionId = extensionId;
    this.storage = { local: {}, session: {}, sync: {} };
    this.pages = new Map(); // Page -> { kind: "sw"|"offscreen"|"ext"|"tab", tabId? }
    this.badges = {}; // "global" | tabId -> text
    this.registered = [];
    this.createdTabs = [];
    this.log = [];
    this.nextTabId = 100;
    /** The Lumi app's native messaging host: (msg) => ({ reply }) | ({ error: "<Chrome's lastError>" }). Default: not installed. */
    this.nativeHost = () => ({ error: "Specified native messaging host not found." });
    this.nativeRequests = [];
    this.activeTab = null;
    this.captures = 0;
  }

  async init() {
    await this.context.addInitScript({ content: `window.__HARNESS__ = ${JSON.stringify({ base: this.base, extensionId: this.extensionId })};\n${SHIM}` });
    await this.context.exposeBinding("__hub", ({ page }, op, payload) => this.handle(page, op, payload));
  }

  info(page) {
    return this.pages.get(page);
  }

  tabFor(page) {
    const i = this.info(page);
    return i?.kind === "tab" ? { id: i.tabId, url: page.url(), title: "", windowId: 1, active: true } : undefined;
  }

  tabPage(tabId) {
    for (const [p, i] of this.pages) if (i.kind === "tab" && i.tabId === tabId && !p.isClosed()) return p;
    return null;
  }

  async openExtPage(path, kind = "ext", viewport) {
    const page = await this.context.newPage();
    if (viewport) await page.setViewportSize(viewport);
    this.pages.set(page, { kind });
    page.on("console", (m) => this.log.push(`[${kind}] ${m.type()}: ${m.text()}`));
    page.on("pageerror", (e) => this.log.push(`[${kind}] pageerror: ${e.message}`));
    page.on("close", () => this.pages.delete(page));
    await page.goto(`${this.base}/${path}`);
    return page;
  }

  async openServiceWorker() {
    const page = await this.openExtPage("__sw.html", "sw");
    await page.waitForFunction(() => !!window.chrome?.runtime?.onMessage?._listeners?.size);
    await page.evaluate(() => window.chrome.runtime.onInstalled._fire({ reason: "install" }));
    this.sw = page;
    return page;
  }

  async openTab(url, { injectContent = true } = {}) {
    const page = await this.context.newPage();
    const tabId = this.nextTabId++;
    this.pages.set(page, { kind: "tab", tabId });
    page.on("console", (m) => this.log.push(`[tab ${tabId}] ${m.type()}: ${m.text()}`));
    page.on("pageerror", (e) => this.log.push(`[tab ${tabId}] pageerror: ${e.message}`));
    page.on("close", () => {
      this.pages.delete(page);
      void this.broadcast((p) => p.evaluate((id) => window.__tabEvent?.("removed", id, {}), tabId), ["sw", "ext"]);
    });
    await page.goto(url);
    if (injectContent) await this.injectContent(page);
    return { page, tabId };
  }

  async injectContent(page) {
    await page.addScriptTag({ url: `${this.base}/content.js` });
  }

  async broadcast(fn, kinds) {
    const targets = [...this.pages].filter(([p, i]) => !p.isClosed() && (!kinds || kinds.includes(i.kind))).map(([p]) => p);
    await Promise.all(targets.map((p) => fn(p).catch(() => undefined)));
  }

  async deliver(page, msg, sender) {
    try {
      return await page.evaluate(([m, s]) => (window.__deliver ? window.__deliver(m, s) : { responded: false }), [msg, sender]);
    } catch {
      return { responded: false };
    }
  }

  async handle(page, op, payload) {
    switch (op) {
      case "runtime.sendMessage": {
        const tab = this.tabFor(page);
        const sender = { id: this.extensionId, url: page.url(), ...(tab ? { tab } : {}) };
        const targets = [...this.pages].filter(([p, i]) => p !== page && !p.isClosed() && i.kind !== "tab").map(([p]) => p);
        if (!targets.length) throw new Error("Could not establish connection. Receiving end does not exist.");
        return await new Promise((resolve) => {
          let left = targets.length;
          for (const t of targets) {
            void this.deliver(t, payload, sender).then((r) => {
              if (r.responded) resolve(r.value);
              if (--left === 0) resolve(undefined);
            });
          }
        });
      }
      case "tabs.sendMessage": {
        const target = this.tabPage(payload.tabId);
        if (!target) throw new Error("Could not establish connection. Receiving end does not exist.");
        const r = await this.deliver(target, payload.msg, { id: this.extensionId });
        return r.responded ? r.value : undefined;
      }
      case "runtime.getContexts": {
        const off = [...this.pages].find(([p, i]) => i.kind === "offscreen" && !p.isClosed());
        return off ? [{ contextType: "OFFSCREEN_DOCUMENT", documentUrl: off[0].url() }] : [];
      }
      case "runtime.openOptionsPage":
        this.createdTabs.push(`${this.base}/options.html`);
        return;
      case "storage.get": {
        const store = this.storage[payload.area];
        let keys = payload.keys;
        if (keys === null) return structuredClone(store);
        if (typeof keys === "string") keys = [keys];
        const out = {};
        if (Array.isArray(keys)) {
          for (const k of keys) if (k in store) out[k] = structuredClone(store[k]);
        } else {
          for (const [k, d] of Object.entries(keys)) out[k] = k in store ? structuredClone(store[k]) : d;
        }
        return out;
      }
      case "storage.set": {
        const store = this.storage[payload.area];
        const changes = {};
        for (const [k, v] of Object.entries(payload.items)) {
          changes[k] = { oldValue: store[k], newValue: v };
          store[k] = v;
        }
        void this.broadcast((p) => p.evaluate(([c, a]) => window.__storageChanged?.(c, a), [changes, payload.area]));
        return;
      }
      case "storage.remove": {
        const store = this.storage[payload.area];
        for (const k of [].concat(payload.keys)) delete store[k];
        return;
      }
      case "storage.clear":
        this.storage[payload.area] = {};
        return;
      case "tabs.query": {
        let tabs = [...this.pages].filter(([p, i]) => i.kind === "tab" && !p.isClosed()).map(([p]) => this.tabFor(p));
        if (payload.url) {
          const pats = [].concat(payload.url).map(globToRegExp);
          tabs = tabs.filter((t) => pats.some((re) => re.test(t.url)));
        }
        if (payload.active) tabs = tabs.slice(-1);
        return tabs;
      }
      case "tabs.get": {
        const p = this.tabPage(payload);
        if (!p) throw new Error(`No tab with id: ${payload}.`);
        return this.tabFor(p);
      }
      case "tabs.create":
        this.createdTabs.push(payload.url);
        return { id: this.nextTabId++, url: payload.url };
      case "action.setBadgeText":
        this.badges[payload.tabId ?? "global"] = payload.text;
        return;
      case "action.getBadgeText":
        return this.badges[payload?.tabId ?? "global"] ?? "";
      case "action.setBadgeBackgroundColor":
      case "action.setBadgeTextColor":
        return;
      case "offscreen.createDocument": {
        if ([...this.pages.values()].some((i) => i.kind === "offscreen")) throw new Error("Only a single offscreen document may be created.");
        if (!payload.reasons?.includes("USER_MEDIA")) throw new Error("expected USER_MEDIA reason");
        const page = await this.openExtPage(payload.url, "offscreen");
        await page.waitForFunction(() => !!window.chrome?.runtime?.onMessage?._listeners?.size);
        this.offscreen = page;
        return;
      }
      case "offscreen.closeDocument": {
        const off = [...this.pages].find(([, i]) => i.kind === "offscreen");
        if (off) await off[0].close();
        return;
      }
      case "scripting.executeScript": {
        const p = this.tabPage(payload.target.tabId);
        if (p) await p.addScriptTag({ url: `${this.base}/${payload.files[0]}` });
        return [];
      }
      case "scripting.registerContentScripts":
        this.registered.push(...payload);
        return;
      case "scripting.unregisterContentScripts":
        this.registered = this.registered.filter((s) => !payload?.ids?.includes(s.id));
        return;
      case "scripting.getRegisteredContentScripts":
        return this.registered.filter((s) => !payload?.ids || payload.ids.includes(s.id));
      case "sidePanel.open":
        return;
      case "native.send":
        this.nativeRequests.push({ name: payload.name, msg: payload.msg });
        if (payload.name !== "ai.lumi.desktop") return { error: "Specified native messaging host not found." };
        return await this.nativeHost(payload.msg);
      case "tabs.update": {
        const p = this.tabPage(payload.id);
        if (!p) throw new Error(`No tab with id: ${payload.id}.`);
        if (payload.props?.active) this.activeTab = payload.id;
        return this.tabFor(p);
      }
      case "tabs.captureVisibleTab": {
        const tabs = [...this.pages].filter(([p, i]) => i.kind === "tab" && !p.isClosed());
        const page = (this.activeTab !== null && this.tabPage(this.activeTab)) || tabs.at(-1)?.[0];
        if (!page) throw new Error("Cannot access contents of the page.");
        this.captures++;
        const png = await page.screenshot({ type: "png" });
        return `data:image/png;base64,${png.toString("base64")}`;
      }
      default:
        throw new Error(`harness: unsupported chrome API ${op}`);
    }
  }
}
