import { compareCatalogs } from "./compare.js";

const $ = (selector) => document.querySelector(selector);
const state = { current: "", supplier: "", result: null };
const labels = {
  new: "Новые",
  changed: "Изменённые",
  unchanged: "Без изменений",
  review: "На проверку",
  unavailable: "Недоступны",
  identicalDuplicatesIgnored: "Дубли учтены один раз",
  missingInSupplier: "Нет в новом прайсе",
};

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function loadExamples() {
  const [current, supplier] = await Promise.all([
    fetch("./data/current.csv").then((response) => response.text()),
    fetch("./data/supplier.csv").then((response) => response.text()),
  ]);
  state.current = current;
  state.supplier = supplier;
  $("#current-name").textContent = "Загружен пример";
  $("#supplier-name").textContent = "Загружен пример";
  run();
}

function readFile(input, key, nameSelector) {
  const file = input.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    state[key] = String(reader.result);
    $(nameSelector).textContent = file.name;
    showMessage("");
  };
  reader.onerror = () => showMessage(`Не удалось прочитать ${file.name}`);
  reader.readAsText(file, "UTF-8");
}

function showMessage(message) {
  const box = $("#message");
  box.textContent = message;
  box.hidden = !message;
}

function money(value) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 4 }).format(value) + " ₽";
}

function sources(entry) {
  return (entry.sources ?? []).map((source) => `${source.source === "current" ? "каталог" : "прайс"}, стр. ${source.line}: ${source.raw}`).join("\n");
}

function addCell(row, text, className = "") {
  row.append(node("td", className, text));
}

function itemTable(entries, kind) {
  const wrap = node("div", "table-wrap");
  const table = node("table");
  const header = node("tr");
  ["Артикул", "Название", "Было", "Стало", "Публикация", "Источник"].forEach((value) => header.append(node("th", "", value)));
  const head = node("thead");
  head.append(header);
  table.append(head);
  const body = node("tbody");
  for (const entry of entries) {
    const row = node("tr");
    addCell(row, entry.sku, "sku");
    addCell(row, entry.name || "—");
    addCell(row, entry.old ? `${money(entry.old.unitPrice)} · ${entry.old.unitStock} шт.` : "—");
    addCell(row, entry.new ? `${money(entry.new.unitPrice)} · ${entry.new.unitStock} шт.` : "—");
    const publish = node("td");
    if (kind === "missing") publish.append(node("span", "tag", "нет данных"));
    else publish.append(node("span", `tag ${entry.publishable ? "tag--yes" : "tag--no"}`, entry.publishable ? "доступно" : "недоступно"));
    row.append(publish);
    addCell(row, sources(entry), "source");
    body.append(row);
  }
  table.append(body); wrap.append(table);
  return wrap;
}

function reviewTable(entries) {
  const wrap = node("div", "table-wrap"), table = node("table"), header = node("tr");
  ["Артикул", "Тип", "Причина", "Исходные строки"].forEach((value) => header.append(node("th", "", value)));
  const head = node("thead");
  head.append(header);
  table.append(head);
  const body = node("tbody");
  for (const entry of entries) {
    const row = node("tr");
    addCell(row, entry.sku || "—", "sku");
    addCell(row, entry.type === "conflicting_duplicate" ? "Конфликт дублей" : "Ошибка данных");
    addCell(row, entry.reasons.join("; "));
    addCell(row, sources(entry), "source");
    body.append(row);
  }
  table.append(body); wrap.append(table);
  return wrap;
}

function section(title, entries, renderer, open = false) {
  const details = node("details", "result-card");
  details.open = open;
  const summary = node("summary");
  summary.append(node("span", "", title), node("span", "count", String(entries.length)));
  details.append(summary);
  details.append(entries.length ? renderer(entries) : node("div", "empty", "Позиций нет"));
  return details;
}

function render(result) {
  const summary = $("#summary");
  summary.replaceChildren();
  for (const key of ["new", "changed", "unchanged", "review", "unavailable", "identicalDuplicatesIgnored", "missingInSupplier"]) {
    const card = node("div", "metric");
    card.append(node("div", "metric__value", String(result.summary[key])), node("div", "metric__label", labels[key]));
    summary.append(card);
  }
  const sections = $("#sections");
  sections.replaceChildren(
    section("Требуют ручной проверки", result.review, reviewTable, result.review.length > 0),
    section("Новые позиции", result.newItems, (items) => itemTable(items, "new"), true),
    section("Изменения цены или наличия", result.changed, (items) => itemTable(items, "changed"), true),
    section("Без изменений", result.unchanged, (items) => itemTable(items, "unchanged")),
    section("Отсутствуют в новом прайсе", result.missingInSupplier, (items) => itemTable(items, "missing")),
  );
  $("#output").hidden = false;
}

function run() {
  try {
    if (!state.current || !state.supplier) throw new Error("Выберите оба CSV-файла");
    state.result = compareCatalogs(state.current, state.supplier);
    showMessage("");
    render(state.result);
  } catch (error) {
    showMessage(error.message);
  }
}

$("#current-file").addEventListener("change", (event) => readFile(event.currentTarget, "current", "#current-name"));
$("#supplier-file").addEventListener("change", (event) => readFile(event.currentTarget, "supplier", "#supplier-name"));
$("#run").addEventListener("click", run);
$("#example").addEventListener("click", () => loadExamples().catch((error) => showMessage(error.message)));
$("#download").addEventListener("click", () => {
  if (!state.result) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(state.result, null, 2)], { type: "application/json" }));
  const link = node("a"); link.href = url; link.download = "result.json"; link.click();
  URL.revokeObjectURL(url);
});

loadExamples().catch((error) => showMessage(`Не удалось загрузить пример: ${error.message}`));
