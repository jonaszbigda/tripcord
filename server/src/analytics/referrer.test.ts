import { describe, expect, it } from "vitest";
import { parseTraffic } from "./referrer";

const site = "shop.example.com";

describe("parseTraffic", () => {
  it("classifies an empty referrer as direct", () => {
    expect(parseTraffic({ pageUrl: "https://shop.example.com/", referrer: null, siteHost: site })).toMatchObject({
      channel: "direct",
      source: null,
      referrer: null,
      referrerHost: null,
    });
  });

  it("classifies search engines as organic", () => {
    expect(
      parseTraffic({ pageUrl: "https://shop.example.com/", referrer: "https://www.google.com/search?q=x", siteHost: site })
    ).toMatchObject({ channel: "organic", source: "google", referrerHost: "www.google.com" });
  });

  it("classifies social hosts as social", () => {
    expect(
      parseTraffic({ pageUrl: "https://shop.example.com/", referrer: "https://t.co/abc", siteHost: site })
    ).toMatchObject({ channel: "social" });
  });

  it("classifies other external hosts as referral", () => {
    expect(
      parseTraffic({ pageUrl: "https://shop.example.com/", referrer: "https://blog.example.org/post", siteHost: site })
    ).toMatchObject({ channel: "referral", source: "blog", referrerHost: "blog.example.org" });
  });

  it("classifies same-host navigation as internal", () => {
    expect(
      parseTraffic({ pageUrl: "https://shop.example.com/b", referrer: "https://shop.example.com/a", siteHost: site })
    ).toMatchObject({ channel: "internal" });
  });

  it("uses UTM medium for paid, email and social", () => {
    const utm = (medium: string) =>
      parseTraffic({
        pageUrl: `https://shop.example.com/?utm_source=news&utm_medium=${medium}&utm_campaign=fall`,
        referrer: null,
        siteHost: site,
      });
    expect(utm("cpc")).toMatchObject({ channel: "paid", source: "news", campaign: "fall" });
    expect(utm("email")).toMatchObject({ channel: "email" });
    expect(utm("social")).toMatchObject({ channel: "social" });
  });

  it("does not call attributed traffic direct even without a referrer", () => {
    expect(
      parseTraffic({
        pageUrl: "https://shop.example.com/?utm_source=newsletter",
        referrer: null,
        siteHost: site,
      })
    ).toMatchObject({ channel: "referral", source: "newsletter" });
  });

  it("honours ?ref= as the source", () => {
    expect(
      parseTraffic({ pageUrl: "https://shop.example.com/?ref=partner", referrer: null, siteHost: site })
    ).toMatchObject({ channel: "referral", source: "partner" });
  });

  it("strips sensitive query params from the stored referrer", () => {
    const result = parseTraffic({
      pageUrl: "https://shop.example.com/",
      referrer: "https://google.com/search?q=private",
      siteHost: site,
    });
    expect(result.referrer).toBe("https://google.com/search");
  });
});
