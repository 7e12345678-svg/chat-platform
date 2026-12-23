/* ============================================================
 * ONE VALUE KEPT IN THIS BROWSER, SHARED BY THE WHOLE PAGE
 *
 * localStorage only tells other tabs about a change; this also
 * tells the components in this one (useSyncExternalStore).
 * Where nothing can be saved (private mode, storage full) the
 * value still lasts while the page is open.
 * ============================================================ */

export interface LocalStore {
  get: () => string | null;
  /** null forgets the value. */
  set: (value: string | null) => void;
  subscribe: (callback: () => void) => () => void;
}

export function createLocalStore(key: string): LocalStore {
  const listeners = new Set<() => void>();
  /** The value that could not be saved, if any. */
  let unsaved: { value: string | null } | null = null;

  return {
    get() {
      if (unsaved) return unsaved.value;

      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },

    set(value) {
      try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
        unsaved = null;
      } catch {
        unsaved = { value };
      }

      listeners.forEach((listener) => listener());
    },

    subscribe(callback) {
      // key null: another tab cleared everything.
      const handleStorage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) callback();
      };

      listeners.add(callback);
      window.addEventListener("storage", handleStorage);

      return () => {
        listeners.delete(callback);
        window.removeEventListener("storage", handleStorage);
      };
    },
  };
}
