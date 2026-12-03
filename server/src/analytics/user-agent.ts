import Bowser from "bowser";
import { isbot } from "isbot";

export interface DeviceInfo {
  browser: string;
  os: string;
  deviceType: string;
  isBot: boolean;
}

const BROWSER_NAMES: Record<string, string> = {
  chrome: "Chrome",
  chromium: "Chrome",
  safari: "Safari",
  firefox: "Firefox",
  "microsoft edge": "Edge",
  edge: "Edge",
  opera: "Opera",
  "opera mini": "Opera",
  "opera touch": "Opera",
  "samsung internet": "Samsung Internet",
  "samsung browser": "Samsung Internet",
  ie: "Internet Explorer",
  "internet explorer": "Internet Explorer",
};

const OS_NAMES: Record<string, string> = {
  windows: "Windows",
  macos: "macOS",
  "mac os": "macOS",
  ios: "iOS",
  ipados: "iPadOS",
  android: "Android",
  linux: "Linux",
  chromeos: "ChromeOS",
  "chrome os": "ChromeOS",
};

const DEVICE_TYPES = new Set(["desktop", "mobile", "tablet", "tv"]);

function normalizeBrowser(name: string | undefined): string {
  if (!name) return "Other";
  return BROWSER_NAMES[name.toLowerCase()] ?? "Other";
}

function normalizeOs(name: string | undefined): string {
  if (!name) return "Other";
  return OS_NAMES[name.toLowerCase()] ?? "Other";
}

function normalizeDeviceType(type: string | undefined, os: string): string {
  if (type && DEVICE_TYPES.has(type)) {
    return type;
  }
  if (os === "iOS" || os === "Android") return "mobile";
  return "other";
}

export function parseUserAgent(ua: string | undefined): DeviceInfo {
  if (!ua) {
    return { browser: "Other", os: "Other", deviceType: "other", isBot: false };
  }
  const bot = isbot(ua);
  let browser = "Other";
  let os = "Other";
  let deviceType = "other";
  try {
    const parsed = Bowser.parse(ua);
    browser = normalizeBrowser(parsed.browser.name);
    os = normalizeOs(parsed.os.name);
    deviceType = normalizeDeviceType(parsed.platform.type, os);
  } catch {
    // A malformed UA is still a UA; classify it as unknown rather than fail ingest.
  }
  return { browser, os, deviceType, isBot: bot };
}
