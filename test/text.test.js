import test from "node:test";
import assert from "node:assert/strict";
import { fixMojibake, nameFromHeaders, personName, safeDecodeURIComponent } from "../lib/text.js";

const broken = Buffer.from("Иван Петров", "utf8").toString("latin1");

test("mojibake latin1 -> utf8 чинится", () => {
  assert.equal(fixMojibake(broken), "Иван Петров");
});

test("нормальная кириллица и латиница не портятся", () => {
  assert.equal(fixMojibake("Иван Петров"), "Иван Петров");
  assert.equal(fixMojibake("John Smith"), "John Smith");
  assert.equal(fixMojibake(""), "");
});

test("Encoded-заголовок декодируется и приоритетнее raw", () => {
  const headers = {
    "x-vibe-user-name-encoded": encodeURIComponent("Олеся Старжинская"),
    "x-vibe-user-name": broken,
  };
  assert.equal(nameFromHeaders(headers), "Олеся Старжинская");
});

test("raw-заголовок без Encoded тоже приводится в порядок", () => {
  assert.equal(nameFromHeaders({ "x-vibe-user-name": broken }), "Иван Петров");
  assert.equal(nameFromHeaders({}), "");
});

test("битый percent-encoding не роняет сервер", () => {
  assert.equal(safeDecodeURIComponent("%E0%A4%A"), "%E0%A4%A");
  assert.equal(safeDecodeURIComponent("%D0%98"), "И");
});

test("personName собирает ФИО и чинит каждое поле", () => {
  assert.equal(personName({ lastName: broken, name: broken, secondName: broken }), "Иван Петров Иван Петров Иван Петров");
  assert.equal(personName({ name: "Анна" }), "Анна");
  assert.equal(personName(null), "");
});
