import test from "node:test";
import assert from "node:assert/strict";
import { pickCurrency, formatMoney } from "../lib/money.js";

test("pickCurrency находит базовую валюту портала", () => {
  const result = pickCurrency([
    { id: "USD", base: false, fullName: "Доллар" },
    { id: "BYN", base: true, fullName: "Белорусский рубль" },
  ]);
  assert.equal(result.base, "BYN");
  assert.equal(result.multiple, true);
  assert.equal(result.currencies.length, 2);
});

test("pickCurrency переживает пустой список и мусор", () => {
  assert.equal(pickCurrency([]).base, null);
  assert.equal(pickCurrency(null).base, null);
  assert.equal(pickCurrency([{ id: 42 }]).base, null);
});

test("formatMoney ставит код валюты и терпит неизвестный", () => {
  // Intl разделяет разряды неразрывным пробелом — в проверке приводим к обычному.
  const plain = (value) => value.replace(/\u00A0/g, " ");
  const formatted = plain(formatMoney(12345, "BYN"));
  assert.match(formatted, /12\s?345/);
  assert.equal(plain(formatMoney(1000, null)), "1 000");
  // Не трёхбуквенный код — Intl не вызываем, остаётся число.
  assert.equal(plain(formatMoney(1000, "RUBLE")), "1 000");
});
