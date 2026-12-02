import test from "node:test";
import assert from "node:assert/strict";
import { averageDurationDays, formatDays } from "../lib/duration.js";

test("averageDurationDays считает среднее по закрытым сделкам", () => {
  const result = averageDurationDays([
    { createdAt: "2026-01-01T00:00:00Z", closedAt: "2026-01-11T00:00:00Z" }, // 10
    { createdAt: "2026-02-01T00:00:00Z", closedAt: "2026-02-05T00:00:00Z" }, // 4
  ]);
  assert.equal(result.avgDays, 7);
  assert.equal(result.counted, 2);
  assert.equal(result.skipped, 0);
});

test("averageDurationDays пропускает незакрытые и битые даты", () => {
  const result = averageDurationDays([
    { createdAt: "2026-01-01T00:00:00Z", closedAt: null },
    { createdAt: "2026-01-01T00:00:00Z" },
    { createdAt: "2026-01-01T00:00:00Z", closedAt: "not-a-date" },
    { createdAt: "2026-01-10T00:00:00Z", closedAt: "2026-01-05T00:00:00Z" }, // закрыта раньше создания
    { createdAt: "2026-03-01T00:00:00Z", closedAt: "2026-03-03T12:00:00Z" }, // 2.5
  ]);
  assert.equal(result.counted, 1);
  assert.equal(result.skipped, 4);
  assert.equal(result.avgDays, 2.5);
});

test("averageDurationDays без данных возвращает null, а не ноль", () => {
  const result = averageDurationDays([]);
  assert.equal(result.avgDays, null);
  assert.equal(result.counted, 0);
});

test("formatDays склоняет дни и терпит пустое значение", () => {
  assert.equal(formatDays(null), "—");
  assert.equal(formatDays(1), "1 день");
  assert.equal(formatDays(3), "3 дня");
  assert.equal(formatDays(11), "11 дней");
  assert.equal(formatDays(21), "21 день");
  assert.equal(formatDays(4.5), "4,5 дня");
});
