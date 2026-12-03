export const SERVICE_SCOPES = [
  "projects:read",
  "projects:write",
  "keys:write",
  "analytics:read",
  "reprosteps:read",
  "export:read",
  "data:delete",
] as const;

export type ServiceScope = (typeof SERVICE_SCOPES)[number];

export function isServiceScope(value: string): value is ServiceScope {
  return (SERVICE_SCOPES as readonly string[]).includes(value);
}

/** Validates a caller-supplied scope list; returns undefined if any value is unknown. */
export function normalizeScopes(values: readonly string[]): ServiceScope[] | undefined {
  if (!values.every(isServiceScope)) {
    return undefined;
  }
  return [...new Set(values)];
}

/** `projects:write` implies read; `keys:write` implies listing keys. */
export function hasScope(scopes: readonly string[], required: ServiceScope): boolean {
  if (scopes.includes(required)) return true;
  if (required === "projects:read") return scopes.includes("projects:write");
  return false;
}
