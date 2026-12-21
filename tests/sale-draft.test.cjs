const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../finance.js"), "utf8");
const { normalizeLot, normalizeIncome, saleDraft } = vm.runInNewContext(`${source}\nGastosFinance`);
const params = {
  producto: "Bolso (5)", compra: "2026-06-01", costo: "200", logistica: "10",
  cantidad: "5", fecha: "2026-06-02", precio: "60", descripcion: "Venta de bolso"
};
const lot = normalizeLot({
  id: "a", nombre: params.producto, fechaCompra: params.compra, estado: "inventario",
  costoCurrency: "ARS", costo: 200, gastosLogisticos: 10,
  costoFrozen: { usado_tipo: "venta", usado_valor: 1200 }
});
const income = { currency: "ARS", amount: 60, date: params.fecha };

test("prepares a sale without changing the original purchase or selling any units", () => {
  const before = JSON.stringify(lot);
  const draft = saleDraft(params, [lot], []);
  assert.equal(JSON.stringify(lot), before);
  assert.deepEqual(draft.lot, normalizeLot({ ...lot, cantidad: 5 }));
  assert.equal(draft.price, 60);
  assert.equal(draft.date, params.fecha);
  assert.equal(draft.description, params.descripcion);
  assert.equal(draft.addIncome, true);
});

test("skips adding income only for the same currency, date and amount", () => {
  const lots = [normalizeLot({ ...lot, cantidad: 5 })];
  const others = [{ currency: "USD" }, { date: params.compra }, { amount: 61 }]
    .map(change => normalizeIncome({ ...income, ...change }));
  assert.equal(saleDraft(params, lots, others).addIncome, true);
  assert.equal(saleDraft(params, lots, [...others, normalizeIncome(income)]).addIncome, false);
});

test("rejects invalid quantities, dates and amounts in a draft", () => {
  for (const change of [
    { cantidad: "0" }, { cantidad: "2.5" }, { cantidad: "9007199254740992" },
    { fecha: "2026-06-31" }, { fecha: "2026-05-31" }, { compra: "" },
    { costo: "-1" }, { logistica: "-1" }, { precio: "0" }, { precio: "Infinity" }
  ]) assert.throws(() => saleDraft({ ...params, ...change }, [lot], []));
});

test("rejects missing, ambiguous, mismatched and previously sold inventory", () => {
  const sale = { id: "s", cantidad: 1, fechaVenta: params.fecha, precioVenta: 60, precioVentaCurrency: "ARS" };
  for (const lots of [
    [], [lot, { ...lot, id: "b" }], [normalizeLot({ ...lot, costo: 201 })],
    [normalizeLot({ ...lot, cantidad: 4 })], [normalizeLot({ ...lot, cantidad: 5, ventas: [sale] })]
  ]) assert.throws(() => saleDraft(params, lots, []));
});
