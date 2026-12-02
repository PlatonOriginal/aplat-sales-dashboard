import test from "node:test";
import assert from "node:assert/strict";
import { createCache } from "../lib/cache-store.js";

const denial = Object.assign(new Error("forbidden"), { status: 403, kind: "access_denied" });

test("кэш отдаёт свежее значение без повторного вызова загрузчика", async () => {
  const cache = createCache({ ttlMs: 60_000 });
  let calls = 0;
  const loader = async () => {
    calls += 1;
    return 42;
  };
  assert.equal((await cache.get("k", loader)).value, 42);
  assert.equal((await cache.get("k", loader)).value, 42);
  assert.equal(calls, 1);
});

test("ошибка загрузки не кэшируется как значение", async () => {
  const cache = createCache({ ttlMs: 60_000 });
  await assert.rejects(() =>
    cache.get("k", async () => {
      throw denial;
    }),
  );
  const fresh = await cache.get("k", async () => "новое");
  assert.equal(fresh.value, "новое");
});

test("фоновый отказ в доступе выбрасывает устаревшее значение из кэша", async () => {
  const cache = createCache({ ttlMs: 0 });
  await cache.get("k", async () => "старое");
  // Устаревшее значение отдаётся сразу, обновление идёт фоном и падает с 403.
  await cache.get("k", async () => {
    throw denial;
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  // Если бы запись осталась, следующий вызов вернул бы «старое».
  const next = await cache.get("k", async () => "новое");
  assert.equal(next.value, "новое");
});

test("dropPrefix убирает данные сотрудника после отказа", async () => {
  const cache = createCache({ ttlMs: 60_000 });
  await cache.get("tok1:stats", async () => "a");
  await cache.get("tok1:recent", async () => "b");
  await cache.get("tok2:stats", async () => "c");
  cache.dropPrefix("tok1");
  let reloaded = 0;
  await cache.get("tok1:stats", async () => {
    reloaded += 1;
    return "a2";
  });
  assert.equal(reloaded, 1);
  let otherReloaded = 0;
  await cache.get("tok2:stats", async () => {
    otherReloaded += 1;
    return "c";
  });
  assert.equal(otherReloaded, 0);
});
