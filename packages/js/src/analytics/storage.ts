export interface SafeStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** A storage that never throws: unavailable or blocked storage falls back to memory. */
export function safeStorage(kind: "session" | "local"): SafeStorage {
  const memory = new Map<string, string>();
  const backing = (): Storage | undefined => {
    try {
      return kind === "session" ? sessionStorage : localStorage;
    } catch {
      return undefined;
    }
  };
  return {
    get(key) {
      try {
        return backing()?.getItem(key) ?? memory.get(key) ?? null;
      } catch {
        return memory.get(key) ?? null;
      }
    },
    set(key, value) {
      try {
        const storage = backing();
        if (storage) {
          storage.setItem(key, value);
          return;
        }
      } catch {
        // fall through to memory
      }
      memory.set(key, value);
    },
  };
}
