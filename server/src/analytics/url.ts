const DEFAULT_KEEP_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
] as const;

const MAX_URL_LENGTH = 2048;

export interface SanitizedUrl {
  url: string;
  path: string;
  origin: string;
}

/** Only http(s) URLs are accepted; everything else is not a page URL. */
function parseHttpUrl(value: string): URL | undefined {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
}

function truncate(value: string): string {
  return value.length > MAX_URL_LENGTH ? value.slice(0, MAX_URL_LENGTH) : value;
}

/**
 * Origin + path, plus only the attribution params the caller allows. Fragments
 * and every other query param are dropped: they routinely contain tokens,
 * emails and search terms.
 */
export function sanitizePageUrl(
  value: string,
  keepParams: readonly string[] = DEFAULT_KEEP_PARAMS
): SanitizedUrl | null {
  const parsed = parseHttpUrl(value);
  if (!parsed) {
    return null;
  }
  const path = parsed.pathname || "/";
  const kept = new URLSearchParams();
  for (const name of keepParams) {
    const param = parsed.searchParams.get(name);
    if (param !== null) {
      kept.set(name, param);
    }
  }
  const query = kept.toString();
  return {
    url: truncate(`${parsed.origin}${path}${query ? `?${query}` : ""}`),
    path: path.length > MAX_URL_LENGTH ? path.slice(0, MAX_URL_LENGTH) : path,
    origin: parsed.origin,
  };
}

/** Origin + path of a referrer, with no query string or fragment. */
export function sanitizeReferrer(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const parsed = parseHttpUrl(value);
  if (!parsed) {
    return null;
  }
  return truncate(`${parsed.origin}${parsed.pathname || "/"}`);
}

export function referrerHost(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }
  const parsed = parseHttpUrl(value);
  return parsed ? parsed.hostname.toLowerCase() : null;
}
