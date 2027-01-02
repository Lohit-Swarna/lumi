// What the Chrome Web Store checks on upload, so a store release isn't refused at the last step.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GET_LUMI_URL } from "../../src/shared/pairing";

const manifest = JSON.parse(readFileSync(resolve(__dirname, "../../manifest.json"), "utf8"));

describe("Chrome Web Store listing limits", () => {
  it("keeps the name and description within the store's limits", () => {
    expect(manifest.name.length).toBeLessThanOrEqual(75);
    expect(manifest.short_name.length).toBeLessThanOrEqual(12);
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });

  it("asks only for the permissions the listing explains", () => {
    // docs/release/chrome-web-store.md gives a reason for each; add one there before adding one here
    expect([...manifest.permissions].sort()).toEqual(
      ["activeTab", "nativeMessaging", "offscreen", "scripting", "sidePanel", "storage", "tabCapture"].sort(),
    );
    expect([...manifest.host_permissions].sort()).toEqual(["http://127.0.0.1/*", "http://localhost/*", "https://meet.google.com/*"]);
    expect(manifest.optional_host_permissions).toEqual(["<all_urls>"]);
  });

  it("sends people without the app to Lumi's own download page", () => {
    expect(GET_LUMI_URL).toBe("https://lohit-swarna.github.io/lumi/download/");
  });
});
