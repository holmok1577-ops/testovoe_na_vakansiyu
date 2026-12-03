#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { compareCatalogs } from "./compare.js";

const [currentPath = "data/current.csv", supplierPath = "data/supplier.csv", outputPath = "result.json"] = process.argv.slice(2);
try {
  const [current, supplier] = await Promise.all([readFile(resolve(currentPath), "utf8"), readFile(resolve(supplierPath), "utf8")]);
  const result = compareCatalogs(current, supplier);
  await writeFile(resolve(outputPath), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(result.summary, null, 2));
  console.log(`Результат: ${resolve(outputPath)}`);
} catch (error) {
  console.error(`Ошибка: ${error.message}`);
  process.exitCode = 1;
}
