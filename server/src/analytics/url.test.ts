import { describe, expect, it } from "vitest";
import { referrerHost, sanitizePageUrl, sanitizeReferrer } from "./url";

describe("sanitizePageUrl", () => {
  it("keeps origin and path and drops every unknown query parameter", () => {
    expect(
      sanitizePageUrl("https://shop.example.com/pricing?email=a@b.com&utm_source=newsletter&utm_medium=email#top")
    ).toEqual({
      url: "https://shop.example.com/pricing?utm_source=newsletter&utm_medium=email",
      path: "/pricing",
      origin: "https://shop.example.com",
    });
  });

  it("orders kept params deterministically regardless of input order", () => {
    const a = sanitizePageUrl("https://x.test/?utm_campaign=c&utm_source=s&ref=home");
    const b = sanitizePageUrl("https://x.test/?ref=home&utm_source=s&utm_campaign=c");
    expect(a?.url).toBe(b?.url);
  });

  it("keeps only explicitly allowed params", () => {
    expect(sanitizePageUrl("https://x.test/a?ref=abc&utm_source=s", ["ref"])?.url).toBe("https://x.test/a?ref=abc");
  });

  it("rejects non-http(s) and malformed URLs", () => {
    expect(sanitizePageUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizePageUrl("not a url")).toBeNull();
  });

  it("truncates to 2048 characters", () => {
    const long = `https://x.test/${"a".repeat(3000)}`;
    expect(sanitizePageUrl(long)?.url.length).toBe(2048);
  });
});

describe("sanitizeReferrer", () => {
  it("keeps origin and path, dropping query and fragment", () => {
    expect(sanitizeReferrer("https://google.com/search?q=secret#x")).toBe("https://google.com/search");
  });

  it("returns null for empty and non-http values", () => {
    expect(sanitizeReferrer(null)).toBeNull();
    expect(sanitizeReferrer("android-app://com.example")).toBeNull();
  });
});

describe("referrerHost", () => {
  it("lowercases the hostname", () => {
    expect(referrerHost("https://WWW.Google.COM/x")).toBe("www.google.com");
    expect(referrerHost("")).toBeNull();
  });
});
