const NOT_A_COUNTRY = new Set(["XX", "T1", "A1", "A2", "O1"]);

/**
 * Country only, from a header set by a trusted proxy (Cloudflare by default).
 * No city, no coordinates, and no raw IP ever reaches the database.
 */
export function countryFromHeaders(
  headers: Record<string, string | string[] | undefined>,
  headerName: string
): string | null {
  if (!headerName) {
    return null;
  }
  const raw = headers[headerName.toLowerCase()];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) {
    return null;
  }
  const country = value.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(country) && !NOT_A_COUNTRY.has(country) ? country : null;
}
