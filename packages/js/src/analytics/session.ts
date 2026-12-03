import { randomId } from "../core/ids";
import { safeStorage, type SafeStorage } from "./storage";

const SESSION_KEY = "tripcord:session";

interface StoredSession {
  id: string;
  lastActivity: number;
}

export interface AnalyticsSession {
  getSessionId(): string;
  touch(): void;
}

export interface SessionOptions {
  timeoutMinutes?: number;
  storage?: SafeStorage;
  now?: () => number;
  generateId?: () => string;
}

/** Analytics sessions live independently of the reprostep buffer. */
export function createAnalyticsSession(options: SessionOptions = {}): AnalyticsSession {
  const timeoutMs = (options.timeoutMinutes ?? 30) * 60_000;
  const storage = options.storage ?? safeStorage("session");
  const now = options.now ?? Date.now;
  const generateId = options.generateId ?? randomId;

  function read(): StoredSession | undefined {
    const raw = storage.get(SESSION_KEY);
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw) as Partial<StoredSession>;
      return typeof parsed.id === "string" && typeof parsed.lastActivity === "number"
        ? { id: parsed.id, lastActivity: parsed.lastActivity }
        : undefined;
    } catch {
      return undefined;
    }
  }

  function write(session: StoredSession): void {
    storage.set(SESSION_KEY, JSON.stringify(session));
  }

  let current: StoredSession | undefined;
  const existing = read();
  current =
    existing && now() - existing.lastActivity <= timeoutMs
      ? existing
      : { id: generateId(), lastActivity: now() };
  write(current);

  return {
    getSessionId() {
      const stored = read();
      if (!stored || now() - stored.lastActivity > timeoutMs) {
        current = { id: generateId(), lastActivity: now() };
        write(current);
        return current.id;
      }
      current = stored;
      return stored.id;
    },
    touch() {
      if (!current || now() - current.lastActivity > timeoutMs) {
        current = { id: generateId(), lastActivity: now() };
      } else {
        current = { ...current, lastActivity: now() };
      }
      write(current);
    },
  };
}
