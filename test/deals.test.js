import test from "node:test";
import assert from "node:assert/strict";
import { mapDealRow, mapDealRows } from "../lib/deals.js";

const stageNames = new Map([["C1:NEW", "Контакт"]]);
const userNames = new Map([[7, "Старжинская Олеся"]]);

test("mapDealRow собирает строку с названием стадии и ответственным", () => {
  const row = mapDealRow(
    { id: 12, title: "Поставка лицензий", amount: 1500, currencyId: "BYN", stageId: "C1:NEW", assignedById: 7, createdAt: "2026-02-01T10:00:00Z" },
    { stageNames, userNames, fallbackCurrency: "BYN" },
  );
  assert.equal(row.title, "Поставка лицензий");
  assert.equal(row.stageName, "Контакт");
  assert.equal(row.responsibleName, "Старжинская Олеся");
  assert.equal(row.amount, 1500);
  assert.equal(row.currency, "BYN");
});

test("mapDealRow не выдумывает данные: пустое название, нет стадии, нет ответственного", () => {
  const row = mapDealRow(
    { id: 5, title: "  ", assignedById: 0, stageId: "" },
    { stageNames, userNames, fallbackCurrency: "USD" },
  );
  assert.equal(row.title, "Сделка 5");
  assert.equal(row.stageName, "Без стадии");
  assert.equal(row.responsibleName, null);
  assert.equal(row.currency, "USD");
  assert.equal(row.amount, 0);
});

test("mapDealRows отбрасывает битые строки и чинит кодировку названия", () => {
  const broken = Buffer.from("Сделка «Весна»", "utf8").toString("latin1");
  const rows = mapDealRows([{ id: 1, title: broken }, null, { title: "без id" }], { stageNames, userNames });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].title, "Сделка «Весна»");
});
