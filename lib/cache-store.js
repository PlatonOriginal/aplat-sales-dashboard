// Кэш «свежий — отдаём сразу, устаревший — отдаём и обновляем в фоне».
// Отдельно важное правило: подтверждённый отказ в доступе (401/403) не должен
// оставлять в кэше прежние данные — иначе интерфейс показывает цифры, к которым
// у сотрудника больше нет прав.

export function createCache({ ttlMs, maxEntries = 300 }) {
  const store = new Map();
  const inflight = new Map();

  function trim() {
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value;
      store.delete(oldest);
    }
  }

  function drop(key) {
    store.delete(key);
  }

  function dropPrefix(prefix) {
    for (const key of [...store.keys()]) {
      if (key.startsWith(prefix)) store.delete(key);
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

  /** Ошибка, после которой старые данные показывать нельзя. */
  function isAccessDenial(err) {
    const status = err?.status;
    if (status === 401 || status === 403) return true;
    return ["denied", "no_portal_access", "access_denied", "forbidden", "session_invalid", "no_session"].includes(err?.kind);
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
        load(key, loader).catch((err) => {
          console.log(`[cache] background refresh failed: ${err?.kind || err?.message}`);
          // Отказ в доступе — данные больше не валидны: убираем их из кэша.
          if (isAccessDenial(err)) drop(key);
        });
      }
      return { value: hit.value, at: hit.at, stale: true, refreshing: true };
    }
    try {
      const { value } = await load(key, loader);
      return { value, at: Date.now(), stale: false, refreshing: false };
    } catch (err) {
      if (isAccessDenial(err)) drop(key);
      throw err;
    }
  }

  return { get, drop, dropPrefix, isAccessDenial };
}
