import { describe, expect, it } from "vitest";
import { parseUserAgent } from "./user-agent";

const CHROME_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";
const SAFARI_IPAD =
  "Mozilla/5.0 (iPad; CPU OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const FIREFOX =
  "Mozilla/5.0 (X11; Linux x86_64; rv:121.0) Gecko/20100101 Firefox/121.0";
const BOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";

describe("parseUserAgent", () => {
  it("classifies desktop Chrome on Windows", () => {
    expect(parseUserAgent(CHROME_DESKTOP)).toEqual({
      browser: "Chrome",
      os: "Windows",
      deviceType: "desktop",
      isBot: false,
    });
  });

  it("classifies iPhone and iPad", () => {
    expect(parseUserAgent(SAFARI_IPHONE)).toMatchObject({ browser: "Safari", os: "iOS", deviceType: "mobile" });
    expect(parseUserAgent(SAFARI_IPAD)).toMatchObject({ os: "iOS", deviceType: "tablet" });
  });

  it("classifies Android mobile and Firefox on Linux", () => {
    expect(parseUserAgent(ANDROID)).toMatchObject({ browser: "Chrome", os: "Android", deviceType: "mobile" });
    expect(parseUserAgent(FIREFOX)).toMatchObject({ browser: "Firefox", os: "Linux", deviceType: "desktop" });
  });

  it("flags bots while keeping parsed device information", () => {
    expect(parseUserAgent(BOT)).toMatchObject({ isBot: true });
  });

  it("returns Other/other for an empty or unknown UA", () => {
    expect(parseUserAgent(undefined)).toEqual({ browser: "Other", os: "Other", deviceType: "other", isBot: false });
    expect(parseUserAgent("something-weird")).toMatchObject({ browser: "Other", os: "Other" });
  });
});
