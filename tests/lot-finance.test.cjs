const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = readFileSync(path.join(__dirname, "../finance.js"), "utf8");
const { normalizeLot, lotShare } = vm.runInNewContext(`${source}\nGastosFinance`);
const purchase = {
  id: "lot", nombre: "Producto (10)", fechaCompra: "2026-12-18", estado: "inventario",
  costoCurrency: "ARS", costo: 195000, gastosLogisticos: 5000,
  costoFrozen: { usado_tipo: "venta", usado_valor: 1690 }
};
const sale = {
  id: "first", fechaVenta: "2026-12-21", cantidad: 1, descripcion: "Talle L",
  precioVentaCurrency: "ARS", precioVenta: 30000
};

test("legacy purchases stay single units until explicitly assigned a quantity", () => {
  const original = normalizeLot(purchase);
  assert.equal(original.cantidad, 1);
  assert.equal(original.ventas.length, 0);
  const lot = normalizeLot({ ...original, cantidad: 10, ventas: [sale] });
  assert.equal(lot.estado, "inventario");
  assert.equal(lot.cantidad - lot.ventas[0].cantidad, 9);
  assert.equal(lot.costo, purchase.costo);
  assert.equal(lot.costoFrozen, purchase.costoFrozen);
  const first = lot.ventas[0];
  assert.equal(first.descripcion, sale.descripcion);
  assert.deepEqual({ ...first.parte }, { costo: 19500, costoArs: 19500, costoUsd: 11.54, gastosLogisticos: 500 });
  assert.equal(first.gananciaNetaArs, 10000);
  assert.equal(first.margenPct, 33.33);
  assert.equal(first.precioVentaUsd, null);
  assert.equal(JSON.stringify(normalizeLot(lot)), JSON.stringify(lot));
});

test("legacy completed sales retain their own frozen quote and can be undone", () => {
  const quote = { usado_tipo: "venta", usado_valor: 1600 };
  const lot = normalizeLot({
    ...purchase, estado: "vendido", fechaVenta: sale.fechaVenta,
    precioVentaCurrency: "USD", precioVenta: 150, precioVentaFrozen: quote
  });
  assert.equal(lot.estado, "vendido");
  assert.equal(Object.hasOwn(lot, "precioVenta"), false);
  assert.equal(lot.ventas.length, 1);
  const [sold] = lot.ventas;
  assert.equal(sold.id, lot.id);
  assert.equal(sold.cantidad, 1);
  assert.equal(sold.precioVentaFrozen, quote);
  assert.equal(sold.gananciaNetaArs, 40000);
  const undone = normalizeLot({ ...lot, ventas: [] });
  assert.equal(undone.estado, "inventario");
  assert.equal(undone.costoArs, 195000);
});

test("each sale has a total price and uses only its units, even after undo", () => {
  const second = { ...sale, id: "second", cantidad: 9, precioVenta: 225000 };
  const lot = normalizeLot({ ...purchase, cantidad: 10, ventas: [sale, second] });
  assert.equal(lot.estado, "vendido");
  assert.equal(lot.ventas[1].parte.costo, 175500);
  assert.equal(lot.ventas[1].parte.gastosLogisticos, 4500);
  assert.equal(lot.ventas[1].gananciaNetaArs, 45000);
  const undone = normalizeLot({ ...lot, ventas: lot.ventas.slice(1) });
  assert.equal(undone.estado, "inventario");
  assert.equal(undone.ventas[0].id, second.id);
  assert.equal(undone.ventas[0].gananciaNetaArs, 45000);
  const resold = normalizeLot({ ...undone, ventas: [...undone.ventas, sale] });
  assert.equal(resold.estado, "vendido");
  assert.equal(resold.ventas[1].gananciaNetaArs, 10000);
});

test("pending ARS conversions only affect the relevant sales", () => {
  const dollarSale = { ...sale, id: "usd", precioVentaCurrency: "USD", precioVenta: 25 };
  const lot = normalizeLot({
    ...purchase, costoCurrency: "USD", costo: 100, costoFrozen: null, costoArs: 100,
    cantidad: 10, ventas: [sale, dollarSale]
  });
  assert.equal(lot.costoNeedsReview, true);
  assert.equal(lot.ventas[0].parte.costoArs, null);
  assert.equal(lot.ventas[0].gananciaNetaArs, null);
  const corrected = normalizeLot({ ...lot, costoFrozen: { usado_valor: 1500 } });
  assert.equal(corrected.costoNeedsReview, undefined);
  assert.equal(corrected.ventas[0].gananciaNetaArs, 14500);
  assert.equal(corrected.ventas[1].margenPct, null);
  const completed = normalizeLot({
    ...corrected, ventas: [sale, { ...dollarSale, precioVentaFrozen: { usado_valor: 1600 } }]
  });
  assert.equal(completed.ventas[1].gananciaNetaArs, 24500);
});

test("partitioning a lot preserves every cent, including historic logistics credits", () => {
  const lot = normalizeLot({
    ...purchase, costo: 100.01, costoFrozen: null, costoUsd: 3.05, gastosLogisticos: -1.03,
    cantidad: 7, ventas: []
  });
  const parts = [lotShare(lot, 1), lotShare(lot, 4, 1), lotShare(lot, 2, 5)];
  for (const key of ["costo", "costoArs", "costoUsd", "gastosLogisticos"]) {
    assert.equal(parts.reduce((sum, part) => sum + Math.round(part[key] * 100), 0), Math.round(lot[key] * 100));
  }
});

test("invalid quantities and overselling are rejected", () => {
  const lot = normalizeLot({ ...purchase, cantidad: 2, ventas: [sale] });
  for (const cantidad of [0, -1, 1.5, "1", NaN, null, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => normalizeLot({ ...purchase, cantidad, ventas: [] }), /entero positivo/);
    assert.throws(() => normalizeLot({ ...lot, ventas: [{ ...sale, cantidad }] }), /entero positivo/);
  }
  assert.throws(() => normalizeLot({ ...lot, ventas: [sale, { ...sale, id: "extra", cantidad: 2 }] }), /stock/);
  assert.throws(() => lotShare(lot, 2, 1), /stock/);
});
