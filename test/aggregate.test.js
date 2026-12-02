import test from "node:test";
import assert from "node:assert/strict";
import { normalizeAggregate, buildStats } from "../lib/stats.js";

test("normalizeAggregate читает groups и мета-флаги", () => {
  const data = {
    count: 42,
    total: 1500000,
    groups: [
      { stageId: "NEW", count: 10, sum: 100000 },
      { stageId: "WON", count: 32, sum: 1400000 },
    ],
    meta: { recordsProcessed: 42, truncated: false },
  };
  const n = normalizeAggregate(data);
  assert.equal(n.count, 42);
  assert.equal(n.total, 1500000);
  assert.equal(n.groups.length, 2);
  assert.equal(n.truncated, false);
});

test("normalizeAggregate терпит плоский массив групп и отсутствие сумм", () => {
  const n = normalizeAggregate([{ stageId: "NEW", count: 7 }]);
  assert.equal(n.groups.length, 1);
  assert.equal(n.total, 0); // сумм в ответе не было — не выдумываем их
  assert.equal(n.count, 7);
});

test("normalizeAggregate читает живой формат aggregates.amount.sum", () => {
  const n = normalizeAggregate({
    count: 2,
    aggregates: { amount: { sum: 1944 } },
    groups: [
      { stageId: "C18:FINAL_INVOICE", count: 1, aggregates: { amount: { sum: 1944 } } },
      { stageId: "WON", count: 1, aggregates: { amount: { sum: 500 } } },
    ],
    meta: { truncated: false },
  });
  assert.equal(n.total, 1944);
  assert.equal(n.groups[0].amount, 1944);
  assert.equal(n.groups[1].amount, 500);
});

test("buildStats раскладывает стадии по типам и считает конверсию", () => {
  const stages = [
    { id: "NEW", name: "Новая", semantic: "process" },
    { id: "PREPARATION", name: "Подготовка", semantic: "process" },
    { id: "WON", name: "Сделка успешна", semantic: "won" },
    { id: "LOSE", name: "Сделка провалена", semantic: "lost" },
  ];
  const aggregate = normalizeAggregate({
    groups: [
      { stageId: "NEW", count: 4, sum: 40000 },
      { stageId: "PREPARATION", count: 6, sum: 60000 },
      { stageId: "WON", count: 6, sum: 300000 },
      { stageId: "LOSE", count: 4, sum: 20000 },
    ],
    meta: { truncated: false },
  });
  const stats = buildStats(aggregate, stages);
  assert.equal(stats.deals, 20);
  assert.equal(stats.amount, 420000);
  assert.equal(stats.won.deals, 6);
  assert.equal(stats.won.amount, 300000);
  assert.equal(stats.lost.deals, 4);
  assert.equal(stats.conversion, 60);
  assert.equal(stats.avgDeal, 21000);
  assert.equal(stats.stages.length, 4);
  assert.equal(stats.open.deals, 10);
});

test("buildStats не делит на ноль на пустой выборке", () => {
  const stats = buildStats(normalizeAggregate({ groups: [], meta: {} }), []);
  assert.equal(stats.deals, 0);
  assert.equal(stats.conversion, 0);
  assert.equal(stats.avgDeal, 0);
});

test("buildStats выносит неклассифицированные сделки отдельно, а не в «В работе»", () => {
  const stages = [
    { id: "NEW", name: "Новая", semantic: "process" },
    { id: "WON", name: "Успешна", semantic: "won" },
  ];
  const aggregate = normalizeAggregate({
    groups: [
      { stageId: "NEW", count: 4, aggregates: { amount: { sum: 400 } } },
      { stageId: "WON", count: 2, aggregates: { amount: { sum: 900 } } },
      { stageId: "ГАЛАКТИКА", count: 5, aggregates: { amount: { sum: 50 } } },
    ],
    meta: { truncated: false },
  });
  const stats = buildStats(aggregate, stages);
  assert.equal(stats.unknown.deals, 5);
  assert.equal(stats.unknown.amount, 50);
  assert.equal(stats.open.deals, 4);
  assert.equal(stats.open.amount, 400);
  assert.equal(stats.partial.stages, true);
  assert.equal(stats.partial.any, true);
});

test("buildStats помечает частичную агрегацию и неполный справочник", () => {
  const truncated = buildStats(
    normalizeAggregate({ groups: [{ stageId: "NEW", count: 3 }], meta: { truncated: true, recordsProcessed: 3 } }),
    [{ id: "NEW", name: "Новая", semantic: "process" }],
  );
  assert.equal(truncated.partial.aggregate, true);
  assert.equal(truncated.partial.any, true);

  const noDictionary = buildStats(
    normalizeAggregate({ groups: [{ stageId: "NEW", count: 1 }], meta: {} }),
    [],
    { stagesPartial: true },
  );
  assert.equal(noDictionary.partial.stages, true);
  assert.equal(noDictionary.unknown.deals, 1);
});
