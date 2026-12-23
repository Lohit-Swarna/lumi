import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../lib/defaults";
import { deepMerge, diff, isEmptyPatch, setPath } from "../lib/settings";
import type { Settings } from "../lib/types";

describe("settings helpers", () => {
  it("deep-merges a partial without mutating the original", () => {
    const base = structuredClone(DEFAULT_SETTINGS);
    const next = deepMerge(base, { audio: { vad_silence_ms: 900 }, assistant: { bot_name: "Iris" } });
    expect(next.audio).toEqual({ vad_engine: "silero", vad_threshold_db: -42, vad_silence_ms: 900 });
    expect(next.assistant.bot_name).toBe("Iris");
    expect(next.assistant.response_policy).toBe("suggest");
    expect(base.audio.vad_silence_ms).toBe(700);
    expect(next.models).toBe(base.models);
  });

  it("ignores undefined values and replaces arrays", () => {
    const merged = deepMerge({ a: [1, 2], b: { c: 1 } }, { a: [3], b: { c: undefined } });
    expect(merged).toEqual({ a: [3], b: { c: 1 } });
  });

  it("diffs to the minimal patch, which merges back to the edited value", () => {
    const edited: Settings = setPath(setPath(DEFAULT_SETTINGS, "privacy.retention_days", 90), "language.translate_to", "de");
    const patch = diff(DEFAULT_SETTINGS, edited);
    expect(patch).toEqual({ privacy: { retention_days: 90 }, language: { translate_to: "de" } });
    expect(deepMerge(DEFAULT_SETTINGS, patch)).toEqual(edited);
    expect(isEmptyPatch(diff(DEFAULT_SETTINGS, structuredClone(DEFAULT_SETTINGS)))).toBe(true);
  });

  it("setPath copies only along the path", () => {
    const next = setPath(DEFAULT_SETTINGS, "audio.vad_threshold_db", -50);
    expect(next.audio.vad_threshold_db).toBe(-50);
    expect(next.models).toBe(DEFAULT_SETTINGS.models);
    expect(DEFAULT_SETTINGS.audio.vad_threshold_db).toBe(-42);
  });
});
