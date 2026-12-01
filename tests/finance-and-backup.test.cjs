const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sandbox = vm.createContext({ structuredClone, addEventListener() {} });
for (const file of ["finance.js", "storage.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), sandbox, { filename: file });
}
const finance = vm.runInContext("GastosFinance", sandbox);
const storage = sandbox.GastosStorage;
const date = "2026-12-01";

test("an income in USD stays in USD when a quote is missing", () => {
  const income = { date, currency: "USD", amount: 100 };
  const totals = finance.monthly([], [income], "2026-12");
  assert.equal(totals.original.USD.income, 100);
  assert.equal(totals.original.ARS.income, 0);
  assert.equal(totals.equivalent.ARS.knownIncome, 0);
  assert.equal(totals.equivalent.ARS.pendingIncome, 1);
  assert.equal(totals.equivalent.USD.pendingIncome, 0);
});

test("legacy fallback is flagged and an explicit quote resolves it", () => {
  const old = finance.normalizeIncome({ date, currency: "USD", amount: 100, ars: 100, usd: 100 });
  assert.equal(old.ars, null);
  assert.equal(old.usd, 100);
  assert.equal(old.conversionNeedsReview, true);
  const updated = finance.normalizeIncome({
    ...old, frozen: { usado_tipo: "venta", usado_valor: 1250, fechaActualizacion: date, fuente: "manual" }
  });
  assert.equal(updated.ars, 125000);
  assert.equal(updated.conversionNeedsReview, undefined);
});

test("resale margin stays pending until both ARS amounts are known", () => {
  const item = {
    costo: 10, costoCurrency: "USD", estado: "vendido",
    precioVenta: 15000, precioVentaCurrency: "ARS", gastosLogisticos: 1000
  };
  assert.equal(finance.normalizeRent(item).margenPct, null);
  const sold = finance.normalizeRent({ ...item, costoFrozen: { usado_valor: 1000 } });
  assert.equal(sold.gananciaNetaArs, 4000);
  assert.equal(sold.margenPct, 26.67);
});

function legacyCopy(overrides = {}) {
  return JSON.stringify({
    version: 1, exportDate: date,
    gastos: [], eventos: [], fechasImp: [], ingresos: [],
    settings: { defaultRateType: "venta", alwaysVentaDefault: true },
    methods: ["Efectivo"], rates: {}, ...overrides
  });
}

test("a v1 copy preserves its historical shape without inventing rent data", () => {
  const migrated = storage.parseBackup(legacyCopy({
    gastos: [
      { id: "evt", type: "evento", date, title: "Evento histórico" },
      { id: "exp", date, currency: "ARS", amount: 2500, frozen: { tipo: "venta", valor: 1250 } }
    ],
    ingresos: [{ id: "inc", date, amount: 5000, description: "Ingreso histórico" }]
  }));
  assert.equal(migrated.eventos[0].description, "Evento histórico");
  assert.equal(migrated.gastos[0].frozen.usado_valor, 1250);
  assert.equal(migrated.ingresos[0].currency, "ARS");
  assert.equal(Object.hasOwn(migrated, "rentabilidad"), false);
});

test("the validator refuses incomplete v2 copies and duplicate records", () => {
  assert.throws(() => storage.parseBackup("{}"), /versión de esta copia/);
  assert.throws(() => storage.parseBackup(legacyCopy({ version: 2 })), /Rentabilidad|rentabilidad/);
  const record = { id: "duplicate", date, amount: 5000, description: "Ingreso" };
  assert.throws(() => storage.parseBackup(legacyCopy({ ingresos: [record, record] })), /ingresos 2/);
});
