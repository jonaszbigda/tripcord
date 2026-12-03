import { randomId } from "../core/ids";
import { safeStorage, type SafeStorage } from "./storage";

const VISITOR_KEY = "tripcord:visitor";

export type VisitorIdentity = "cookieless" | "persistent" | "none";

let memoryVisitor: string | undefined;

/**
 * `persistent` returns a stable local id (the host app decides consent);
 * `cookieless` and `none` return null and the server derives a daily HMAC.
 */
export function getVisitorId(identity: VisitorIdentity, storage: SafeStorage = safeStorage("local")): string | null {
  if (identity !== "persistent") {
    return null;
  }
  const existing = storage.get(VISITOR_KEY) ?? memoryVisitor;
  if (existing) {
    memoryVisitor = existing;
    return existing;
  }
  const id = randomId();
  memoryVisitor = id;
  storage.set(VISITOR_KEY, id);
  return id;
}
