import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compareCatalogs, normalizeSku, parseCsv } from "../src/compare.js";

const fixture = (name) => readFile(new URL(`../data/${name}`, import.meta.url), "utf8");

test("тестовые данные раскладываются по верным категориям", async () => {
  const result = compareCatalogs(await fixture("current.csv"), await fixture("supplier.csv"));
  assert.deepEqual(result.summary, {
    new: 1,
    changed: 3,
    unchanged: 1,
    missingInSupplier: 0,
    review: 3,
    unavailable: 1,
    identicalDuplicatesIgnored: 1,
  });
  assert.deepEqual(result.newItems.map((item) => item.sku), ["PBM-810"]);
  assert.deepEqual(result.changed.map((item) => item.sku), ["PBM-101", "PBM-205", "PBM-410"]);
  assert.equal(result.changed.find((item) => item.sku === "PBM-205").new.unitPrice, 240);
  assert.equal(result.changed.find((item) => item.sku === "PBM-205").new.unitStock, 20);
  assert.equal(result.changed.find((item) => item.sku === "PBM-410").publishable, false);
  assert.deepEqual(result.unchanged.map((item) => item.sku), ["PBM-700"]);
  assert.deepEqual(result.review.map((item) => item.sku), ["PBM-310", "PBM-520", "PBM-820"]);
});

test("конфликтующий дубль не попадает в обычное сравнение", () => {
  const current = "A-1;10;1";
  const supplier = "A-1;Товар;10;1;2\nA-1;Товар;11;1;2";
  const result = compareCatalogs(current, supplier);
  assert.equal(result.review.length, 1);
  assert.equal(result.review[0].type, "conflicting_duplicate");
  assert.equal(result.changed.length + result.unchanged.length + result.newItems.length, 0);
});

test("невалидная строка блокирует весь артикул, даже если есть валидная строка", () => {
  const result = compareCatalogs("A-1;10;1", "A-1;Товар;;1;2\nA-1;Товар;10;1;2");
  assert.equal(result.review.length, 1);
  assert.equal(result.changed.length + result.unchanged.length, 0);
});

test("отсутствующий в прайсе артикул попадает в отдельную категорию", () => {
  const result = compareCatalogs("A-1;10;1\nA-2;20;2", "A-1;Товар;10;1;1");
  assert.deepEqual(result.missingInSupplier.map((item) => item.sku), ["A-2"]);
});

test("парсер понимает BOM, кавычки, точку с запятой и CRLF", () => {
  const current = "\uFEFFартикул;цена;остаток\r\n x-1 ;12,50;2\r\n";
  const supplier = 'артикул;название;цена;штук;упаковок\r\nX-1;"Деталь; малая";25;2;1\r\n';
  const result = compareCatalogs(current, supplier);
  assert.equal(result.unchanged.length, 1);
  assert.equal(result.unchanged[0].name, "Деталь; малая");
  assert.equal(normalizeSku(" x-1 "), "X-1");
  assert.equal(parseCsv('A;"B;C";D')[0].fields[1], "B;C");
});

test("нулевой остаток валиден, но товар недоступен для публикации", () => {
  const result = compareCatalogs("A-1;10;1", "A-1;Товар;10;1;0");
  assert.equal(result.review.length, 0);
  assert.equal(result.changed[0].publishable, false);
  assert.equal(result.summary.unavailable, 1);
});
