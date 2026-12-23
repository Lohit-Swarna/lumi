import { describe, expect, it } from "vitest";
import { detectOS, primaryDownload } from "./os";

const UA = {
  macChrome:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  macSafari:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  winEdge:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  winFirefox: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  linuxFirefox: "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  ubuntuChrome: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  android:
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
  chromebook: "Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
};

describe("detectOS", () => {
  it("recognises desktop systems from the user agent", () => {
    expect(detectOS({ userAgent: UA.macChrome, platform: "MacIntel" })).toBe("mac");
    expect(detectOS({ userAgent: UA.macSafari, platform: "MacIntel" })).toBe("mac");
    expect(detectOS({ userAgent: UA.winEdge, platform: "Win32" })).toBe("windows");
    expect(detectOS({ userAgent: UA.winFirefox })).toBe("windows");
    expect(detectOS({ userAgent: UA.linuxFirefox, platform: "Linux x86_64" })).toBe("linux");
    expect(detectOS({ userAgent: UA.ubuntuChrome })).toBe("linux");
  });

  it("prefers client hints when the browser provides them", () => {
    expect(detectOS({ userAgent: UA.winEdge, uaDataPlatform: "macOS" })).toBe("mac");
    expect(detectOS({ uaDataPlatform: "Windows" })).toBe("windows");
    expect(detectOS({ uaDataPlatform: "Linux" })).toBe("linux");
  });

  it("treats phones, tablets and Chromebooks as mobile (no desktop build to offer)", () => {
    expect(detectOS({ userAgent: UA.android, platform: "Linux armv8l" })).toBe("mobile");
    expect(detectOS({ userAgent: UA.iphone, platform: "iPhone" })).toBe("mobile");
    expect(detectOS({ userAgent: UA.chromebook })).toBe("mobile");
    expect(detectOS({ uaDataPlatform: "Android", uaDataMobile: true })).toBe("mobile");
    // iPadOS asks for desktop pages and reports itself as a Mac, but has a touch screen
    expect(detectOS({ userAgent: UA.macSafari, platform: "MacIntel", maxTouchPoints: 5 })).toBe("mobile");
  });

  it("falls back to unknown", () => {
    expect(detectOS({})).toBe("unknown");
    expect(detectOS({ userAgent: "SomeBot/1.0" })).toBe("unknown");
  });
});

describe("primaryDownload", () => {
  const urls = { macArm: "", macIntel: "", windows: "https://example.org/Lumi.exe", linuxDeb: "", linuxAppImage: "", chrome: "" };

  it("names the platform and links to its installer when it exists", () => {
    expect(primaryDownload("windows", urls)).toEqual({ label: "Download for Windows", href: urls.windows, ready: true });
  });

  it("scrolls to the downloads section while the installer is not published", () => {
    expect(primaryDownload("mac", urls)).toEqual({ label: "Download for macOS", href: "#download", ready: false });
    expect(primaryDownload("linux", urls).label).toBe("Download for Linux");
  });

  it("uses a neutral label when the system is unknown or mobile", () => {
    expect(primaryDownload("mobile", urls)).toEqual({ label: "Download Lumi", href: "#download", ready: false });
    expect(primaryDownload("unknown", urls).label).toBe("Download Lumi");
  });
});
