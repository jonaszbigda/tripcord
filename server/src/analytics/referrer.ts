import { referrerHost as hostOf, sanitizePageUrl, sanitizeReferrer } from "./url";

export type Channel =
  | "direct"
  | "organic"
  | "social"
  | "referral"
  | "paid"
  | "email"
  | "internal"
  | "unknown";

export interface Traffic {
  channel: Channel;
  source: string | null;
  medium: string | null;
  campaign: string | null;
  term: string | null;
  content: string | null;
  referrer: string | null;
  referrerHost: string | null;
}

const SEARCH_HOSTS = [
  "google",
  "bing",
  "duckduckgo",
  "yahoo",
  "yandex",
  "baidu",
  "ecosia",
  "brave",
  "startpage",
];

const SOCIAL_HOSTS = [
  "facebook",
  "instagram",
  "linkedin",
  "twitter",
  "x",
  "tiktok",
  "youtube",
  "pinterest",
  "reddit",
  "whatsapp",
  "telegram",
];

function matchesHost(host: string, names: string[]): boolean {
  if (host === "t.co") return names.includes("twitter");
  const labels = host.split(".");
  return names.some((name) => labels.includes(name));
}

function hostLabel(host: string): string {
  const labels = host.split(".").filter((label) => label !== "www" && label.length > 0);
  return labels[0] ?? host;
}

function clean(value: string | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, 300) : null;
}

function paidMedium(medium: string | null): boolean {
  return medium !== null && /(cpc|ppc|paid|display|cpv|cpm)/i.test(medium);
}

function channelFromMedium(medium: string | null): Channel | undefined {
  if (medium === null) return undefined;
  if (paidMedium(medium)) return "paid";
  if (/^e-?mail$/i.test(medium)) return "email";
  if (/^social$/i.test(medium)) return "social";
  if (/^(organic|seo)$/i.test(medium)) return "organic";
  if (/^referr?al$/i.test(medium)) return "referral";
  if (/^(none|direct)$/i.test(medium)) return "direct";
  return undefined;
}

/**
 * Turns a page URL, a referrer and the site's own host into the dimensions the
 * dashboard reports on. Attribution is UTM-first, then the referrer host.
 */
export function parseTraffic(input: { pageUrl: string; referrer: string | null; siteHost: string }): Traffic {
  const page = sanitizePageUrl(input.pageUrl, [
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "utm_term",
    "utm_content",
    "ref",
  ]);
  const params = page ? new URL(page.url).searchParams : new URLSearchParams();
  const utmSource = clean(params.get("utm_source"));
  const utmMedium = clean(params.get("utm_medium"));
  const campaign = clean(params.get("utm_campaign"));
  const term = clean(params.get("utm_term"));
  const content = clean(params.get("utm_content"));
  const ref = clean(params.get("ref"));

  const referrer = sanitizeReferrer(input.referrer);
  const referrerHost = hostOf(input.referrer);
  const siteHost = input.siteHost.toLowerCase();

  const utmChannel = channelFromMedium(utmMedium);
  let channel: Channel;
  if (utmChannel !== undefined) {
    channel = utmChannel;
  } else if (utmSource !== null || utmMedium !== null || campaign !== null || ref !== null) {
    // UTM present but the medium isn't one we know: it is still an attributed
    // external source, never "direct".
    channel = "referral";
  } else if (referrerHost === null) {
    channel = "direct";
  } else if (referrerHost === siteHost) {
    channel = "internal";
  } else if (matchesHost(referrerHost, SEARCH_HOSTS)) {
    channel = "organic";
  } else if (matchesHost(referrerHost, SOCIAL_HOSTS)) {
    channel = "social";
  } else {
    channel = "referral";
  }

  const source = utmSource ?? ref ?? (referrerHost !== null ? hostLabel(referrerHost) : null);

  return {
    channel,
    source,
    medium: utmMedium,
    campaign,
    term,
    content,
    referrer,
    referrerHost,
  };
}
