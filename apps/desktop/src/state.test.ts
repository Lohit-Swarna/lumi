import { describe, expect, it } from "vitest";
import {
  formatBytes,
  hasModel,
  headline,
  isLocalUrl,
  ollamaAction,
  overall,
  parseRoute,
  pickModel,
  pullPercent,
  shouldAutoOpen,
  type ServicesStatus,
} from "./state";

function status(over: Partial<ServicesStatus> = {}): ServicesStatus {
  return {
    backend_url: "http://127.0.0.1:8000",
    backend_mode: "sidecar",
    backend: { up: false, ok: false, version: null, llm_backend: null, llm_model: null, llm_error: null, search_ok: null, error: "not reachable" },
    sidecar: { state: "stopped", pid: null, restarts: 0, last_error: null, log_file: null },
    ollama_url: "http://127.0.0.1:11434",
    ollama: { up: false, models: [], total_size: 0, error: "not reachable" },
    ollama_installed: false,
    ollama_started_by_app: false,
    checked_at_ms: 1,
    tray_line: "",
    ...over,
  };
}

const up = { up: true, ok: true, version: "1.0.0", llm_backend: "ollama", llm_model: "qwen3:4b", llm_error: null, search_ok: true, error: null };

describe("routes", () => {
  it("parses hashes", () => {
    expect(parseRoute("")).toBe("status");
    expect(parseRoute("#/settings")).toBe("settings");
    expect(parseRoute("#models")).toBe("models");
    expect(parseRoute("#/nope")).toBe("status");
  });
});

describe("overall state", () => {
  it("is unknown before the first check", () => {
    expect(overall(null)).toBe("unknown");
    expect(overall(status({ checked_at_ms: 0 }))).toBe("unknown");
  });
  it("tracks the sidecar", () => {
    expect(overall(status())).toBe("stopped");
    expect(overall(status({ sidecar: { state: "starting", pid: 1, restarts: 0, last_error: null, log_file: null } }))).toBe("starting");
    expect(overall(status({ backend: up }))).toBe("ready");
    expect(overall(status({ backend: { ...up, ok: false } }))).toBe("attention");
  });
  it("explains a missing model", () => {
    const s = status({
      backend: { ...up, ok: false, llm_error: "model 'qwen3:4b' not pulled; run: ollama pull qwen3:4b" },
      ollama: { up: true, models: [], total_size: 0, error: null },
    });
    expect(headline(s, "qwen3:4b").title).toBe("Model not downloaded");
    expect(headline(status({ backend: { ...up, ok: false } }), "qwen3:4b").title).toBe("Ollama is not running");
  });
});

describe("auto open", () => {
  const base = { enabled: true, alreadyOpened: false, view: "status" as const, explicitRoute: false };
  it("opens once when ready", () => {
    expect(shouldAutoOpen({ ...base, status: status({ backend: up }) })).toBe(true);
    expect(shouldAutoOpen({ ...base, alreadyOpened: true, status: status({ backend: up }) })).toBe(false);
  });
  it("never opens when not ready, disabled, or the user chose a view", () => {
    expect(shouldAutoOpen({ ...base, status: status() })).toBe(false);
    expect(shouldAutoOpen({ ...base, enabled: false, status: status({ backend: up }) })).toBe(false);
    expect(shouldAutoOpen({ ...base, view: "settings", status: status({ backend: up }) })).toBe(false);
    expect(shouldAutoOpen({ ...base, explicitRoute: true, status: status({ backend: up }) })).toBe(false);
  });
});

describe("ollama", () => {
  it("suggests start or install only for a local, stopped Ollama", () => {
    expect(ollamaAction(status())).toBe("install");
    expect(ollamaAction(status({ ollama_installed: true }))).toBe("start");
    expect(ollamaAction(status({ ollama: { up: true, models: [], total_size: 0, error: null } }))).toBe("none");
    expect(ollamaAction(status({ ollama_url: "http://gpu-box:11434" }))).toBe("none");
    expect(isLocalUrl("http://localhost:11434")).toBe(true);
    expect(isLocalUrl("garbage")).toBe(false);
  });
  it("computes pull progress", () => {
    expect(pullPercent(null)).toBeNull();
    expect(pullPercent({ name: "m", status: "pulling", completed: 50, total: 200, done: false, error: null })).toBe(25);
    expect(pullPercent({ name: "m", status: "verifying", completed: null, total: null, done: false, error: null })).toBeNull();
    expect(pullPercent({ name: "m", status: "success", completed: null, total: null, done: true, error: null })).toBe(100);
  });
  it("picks the model to pull", () => {
    expect(pickModel({ models: { llm_model: "llama3.2:3b" } }, null, "qwen3:4b")).toBe("llama3.2:3b");
    expect(pickModel(null, up, "x")).toBe("qwen3:4b");
    expect(pickModel(null, { ...up, llm_backend: "fake", llm_model: "fake (demo)" }, "qwen3:4b")).toBe("qwen3:4b");
    expect(pickModel(null, null, "")).toBe("qwen3:4b");
  });
  it("matches model names", () => {
    const models = [{ name: "nomic-embed-text:latest", size: 1, modified_at: "", parameter_size: null, quantization_level: null }];
    expect(hasModel(models, "nomic-embed-text")).toBe(true);
    expect(hasModel(models, "qwen3:4b")).toBe(false);
  });
  it("formats sizes", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(2_600_000_000)).toBe("2.6 GB");
    expect(formatBytes(274_000_000)).toBe("274.0 MB");
  });
});
