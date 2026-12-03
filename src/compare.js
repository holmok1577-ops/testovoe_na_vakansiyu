const HEADERS = new Set(["артикул", "sku", "article"]);

export function parseCsv(text, delimiter = ";") {
  const source = String(text ?? "").replace(/^\uFEFF/, "");
  const rows = [];
  let fields = [], field = "", raw = "", quoted = false, line = 1, rowLine = 1;
  const finish = () => {
    fields.push(field);
    if (fields.some((value) => value.trim() !== "")) rows.push({ fields, line: rowLine, raw });
    fields = []; field = ""; raw = "";
  };
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i], next = source[i + 1];
    if (char === '"') {
      raw += char;
      if (quoted && next === '"') { field += '"'; raw += next; i += 1; }
      else quoted = !quoted;
    } else if (char === delimiter && !quoted) {
      fields.push(field); field = ""; raw += char;
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") i += 1;
      finish(); line += 1; rowLine = line;
    } else {
      field += char; raw += char;
      if (char === "\n") line += 1;
    }
  }
  if (quoted) throw new Error(`Незакрытая кавычка в CSV, строка ${rowLine}`);
  if (field !== "" || fields.length || raw !== "") finish();
  return rows;
}

export const normalizeSku = (value) => String(value ?? "").trim().toUpperCase();

function parseNumber(value, label, { integer = false, positive = false } = {}) {
  const original = String(value ?? "").trim();
  if (!original) return { error: `пустое поле «${label}»` };
  const normalized = original.replace(/[\s\u00A0]/g, "").replace(",", ".");
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return { error: `«${label}» не является числом` };
  const number = Number(normalized);
  if (!Number.isFinite(number)) return { error: `недопустимое значение «${label}»` };
  if (integer && !Number.isInteger(number)) return { error: `«${label}» должно быть целым` };
  if (positive ? number <= 0 : number < 0) return { error: positive ? `«${label}» должно быть больше 0` : `«${label}» не может быть отрицательным` };
  return { value: number };
}

const ref = (row, source) => ({ source, line: row.line, raw: row.raw });
const dataRows = (rows) => rows.length && HEADERS.has(String(rows[0].fields[0] ?? "").trim().toLowerCase()) ? rows.slice(1) : rows;

function readCurrent(text) {
  const valid = [], errors = [], invalidSkus = new Set();
  for (const row of dataRows(parseCsv(text))) {
    const sku = normalizeSku(row.fields[0]), reasons = [];
    if (row.fields.length !== 3) reasons.push(`ожидалось 3 поля, получено ${row.fields.length}`);
    if (!sku) reasons.push("пустой артикул");
    const price = parseNumber(row.fields[1], "цена за штуку");
    const stock = parseNumber(row.fields[2], "остаток в штуках", { integer: true });
    if (price.error) reasons.push(price.error);
    if (stock.error) reasons.push(stock.error);
    if (reasons.length) {
      if (sku) invalidSkus.add(sku);
      errors.push({ type: "validation_error", sku: sku || null, reasons, sources: [ref(row, "current")] });
    } else valid.push({ sku, unitPrice: price.value, unitStock: stock.value, sources: [ref(row, "current")] });
  }
  return { valid, errors, invalidSkus };
}

function readSupplier(text) {
  const valid = [], errors = [], invalidSkus = new Set();
  for (const row of dataRows(parseCsv(text))) {
    const sku = normalizeSku(row.fields[0]), name = String(row.fields[1] ?? "").trim(), reasons = [];
    if (row.fields.length !== 5) reasons.push(`ожидалось 5 полей, получено ${row.fields.length}`);
    if (!sku) reasons.push("пустой артикул");
    if (!name) reasons.push("пустое название");
    const price = parseNumber(row.fields[2], "цена упаковки");
    const size = parseNumber(row.fields[3], "штук в упаковке", { integer: true, positive: true });
    const stock = parseNumber(row.fields[4], "остаток упаковок", { integer: true });
    for (const parsed of [price, size, stock]) if (parsed.error) reasons.push(parsed.error);
    if (reasons.length) {
      if (sku) invalidSkus.add(sku);
      errors.push({ type: "validation_error", sku: sku || null, reasons, sources: [ref(row, "supplier")] });
    } else {
      valid.push({ sku, name, packagePrice: price.value, packageSize: size.value, packageStock: stock.value,
        unitPrice: price.value / size.value, unitStock: stock.value * size.value,
        publishable: stock.value * size.value > 0, sources: [ref(row, "supplier")] });
    }
  }
  return { valid, errors, invalidSkus };
}

function equalRows(a, b, source) {
  return source === "current"
    ? a.unitPrice === b.unitPrice && a.unitStock === b.unitStock
    : a.name === b.name && a.packagePrice === b.packagePrice && a.packageSize === b.packageSize && a.packageStock === b.packageStock;
}

function deduplicate(rows, source, invalidSkus) {
  const groups = new Map(), map = new Map(), errors = [], duplicates = [];
  for (const row of rows) { if (!groups.has(row.sku)) groups.set(row.sku, []); groups.get(row.sku).push(row); }
  for (const [sku, group] of groups) {
    if (invalidSkus.has(sku)) continue;
    if (group.every((row) => equalRows(group[0], row, source))) {
      const merged = { ...group[0], sources: group.flatMap((row) => row.sources) };
      map.set(sku, merged);
      if (group.length > 1) duplicates.push({ sku, source, ignored: group.length - 1, sources: merged.sources });
    } else {
      invalidSkus.add(sku);
      errors.push({ type: "conflicting_duplicate", sku,
        reasons: ["один артикул имеет разные значения — требуется ручная проверка"],
        sources: group.flatMap((row) => row.sources) });
    }
  }
  for (const sku of invalidSkus) map.delete(sku);
  return { map, errors, duplicates };
}

const sameNumber = (a, b) => Math.abs(a - b) <= Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
const item = (current, supplier) => ({ sku: supplier.sku, name: supplier.name,
  old: current ? { unitPrice: current.unitPrice, unitStock: current.unitStock } : null,
  new: { unitPrice: supplier.unitPrice, unitStock: supplier.unitStock }, publishable: supplier.publishable,
  sources: [...(current?.sources ?? []), ...supplier.sources] });

export function compareCatalogs(currentCsv, supplierCsv) {
  const current = readCurrent(currentCsv), supplier = readSupplier(supplierCsv);
  const oldData = deduplicate(current.valid, "current", current.invalidSkus);
  const newData = deduplicate(supplier.valid, "supplier", supplier.invalidSkus);
  const blocked = new Set([...current.invalidSkus, ...supplier.invalidSkus]);
  for (const sku of blocked) { oldData.map.delete(sku); newData.map.delete(sku); }
  const result = { generatedAt: new Date().toISOString(), summary: {}, newItems: [], changed: [], unchanged: [],
    missingInSupplier: [], review: [...current.errors, ...supplier.errors, ...oldData.errors, ...newData.errors],
    identicalDuplicatesIgnored: [...oldData.duplicates, ...newData.duplicates] };
  for (const [sku, next] of newData.map) {
    const previous = oldData.map.get(sku);
    if (!previous) { result.newItems.push(item(null, next)); continue; }
    const priceChanged = !sameNumber(previous.unitPrice, next.unitPrice);
    const stockChanged = previous.unitStock !== next.unitStock;
    const compared = { ...item(previous, next), priceChanged, stockChanged };
    (priceChanged || stockChanged ? result.changed : result.unchanged).push(compared);
  }
  for (const [sku, previous] of oldData.map) {
    if (!newData.map.has(sku) && !blocked.has(sku)) result.missingInSupplier.push({ sku,
      old: { unitPrice: previous.unitPrice, unitStock: previous.unitStock }, sources: previous.sources });
  }
  const bySku = (a, b) => String(a.sku).localeCompare(String(b.sku), "ru");
  for (const key of ["newItems", "changed", "unchanged", "missingInSupplier", "review", "identicalDuplicatesIgnored"]) result[key].sort(bySku);
  result.summary = { new: result.newItems.length, changed: result.changed.length, unchanged: result.unchanged.length,
    missingInSupplier: result.missingInSupplier.length, review: result.review.length,
    unavailable: [...result.newItems, ...result.changed, ...result.unchanged].filter((entry) => !entry.publishable).length,
    identicalDuplicatesIgnored: result.identicalDuplicatesIgnored.reduce((sum, entry) => sum + entry.ignored, 0) };
  return result;
}
