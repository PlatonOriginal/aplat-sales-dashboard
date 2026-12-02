// Кэш «свежий — отдаём сразу, устаревший — отдаём и обновляем в фоне».
// Посетитель никогда не ждёт портал повторно: только самый первый запрос.

export function createCache({ ttlMs, maxEntries = 300 }) {
  const store = new Map();
  const inflight = new Map();

  function trim() {
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value;
      store.delete(oldest);
    }
  }

  async function load(key, loader) {
    if (inflight.has(key)) return inflight.get(key);
    const promise = (async () => {
      try {
        const value = await loader();
        store.set(key, { value, at: Date.now() });
        trim();
        return { value, fresh: true };
      } finally {
        inflight.delete(key);
      }
    })();
    inflight.set(key, promise);
    return promise;
  }

  /**
   * @returns {Promise<{value:any, at:number, stale:boolean, refreshing:boolean}>}
   */
  async function get(key, loader) {
    const hit = store.get(key);
    const now = Date.now();
    if (hit && now - hit.at < ttlMs) {
      return { value: hit.value, at: hit.at, stale: false, refreshing: false };
    }
    if (hit) {
      // Данные есть — отдаём их сразу, обновление идёт фоном.
      if (!inflight.has(key)) {
        load(key, loader).catch((err) => console.log(`[cache] background refresh failed: ${err?.message}`));
      }
      return { value: hit.value, at: hit.at, stale: true, refreshing: true };
    }
    const { value } = await load(key, loader);
    return { value, at: Date.now(), stale: false, refreshing: false };
  }

  return { get };
}
