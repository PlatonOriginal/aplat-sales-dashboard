import test from "node:test";
import assert from "node:assert/strict";
import { resolvePeriod, periodFilter, isValidDateOnly } from "../lib/period.js";

const now = new Date("2026-03-15T10:30:00Z");

test("today: один день, верхняя граница исключающая", () => {
  const p = resolvePeriod({ period: "today" }, now);
  assert.deepEqual(p, { period: "today", from: "2026-03-15", to: "2026-03-16", label: "Сегодня" });
});

test("month: с первого числа месяца", () => {
  const p = resolvePeriod({ period: "month" }, now);
  assert.equal(p.from, "2026-03-01");
  assert.equal(p.to, "2026-03-16");
});

test("last30: 30 календарных дней включая сегодня", () => {
  const p = resolvePeriod({ period: "last30" }, now);
  assert.equal(p.from, "2026-02-14");
  assert.equal(p.to, "2026-03-16");
});

test("lastQuarter: 90 календарных дней включая сегодня", () => {
  const p = resolvePeriod({ period: "lastQuarter" }, now);
  assert.equal(p.to, "2026-03-16");
  // 15.03.2026 минус 89 дней = 16.12.2025
  assert.equal(p.from, "2025-12-16");
  assert.equal(p.label, "Последний квартал");
});

test("lastYear: 365 календарных дней включая сегодня", () => {
  const p = resolvePeriod({ period: "lastYear" }, now);
  assert.equal(p.to, "2026-03-16");
  // 15.03.2026 минус 364 дня = 16.03.2025 — окно ровно в 365 дней
  assert.equal(p.from, "2025-03-16");
  assert.equal(p.label, "Последний год");
});

test("all: без границ и без фильтра", () => {
  const p = resolvePeriod({ period: "all" }, now);
  assert.equal(p.from, null);
  assert.equal(p.to, null);
  assert.equal(periodFilter(p), null);
});

test("custom: дата окончания включается в период", () => {
  const p = resolvePeriod({ period: "custom", from: "2026-01-01", to: "2026-01-31" }, now);
  assert.equal(p.to, "2026-02-01");
  assert.deepEqual(periodFilter(p), { createdAt: { $gte: "2026-01-01", $lt: "2026-02-01" } });
});

test("custom: перевёрнутый диапазон и мусор отклоняются", () => {
  assert.throws(() => resolvePeriod({ period: "custom", from: "2026-02-01", to: "2026-01-01" }, now), /позже/);
  assert.throws(() => resolvePeriod({ period: "custom", from: "01.02.2026", to: "2026-01-01" }, now), /YYYY-MM-DD/);
  assert.throws(() => resolvePeriod({ period: "yesterday" }, now), /Неизвестный период/);
});

test("isValidDateOnly отсекает несуществующие даты", () => {
  assert.equal(isValidDateOnly("2026-02-30"), false);
  assert.equal(isValidDateOnly("2026-02-28"), true);
  assert.equal(isValidDateOnly("28.02.2026"), false);
});
