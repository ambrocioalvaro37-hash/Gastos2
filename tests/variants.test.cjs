const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sandbox = vm.createContext({ structuredClone, Blob, atob, btoa, addEventListener() {} });
for (const file of ["finance.js", "storage.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), sandbox);
}
const finance = vm.runInContext("GastosFinance", sandbox);
const plain = value => JSON.parse(JSON.stringify(value));
const date = "2026-12-20";
const variantes = [
  { color:"Negro", talle:"M", cantidad:2 }, { color:"Negro", talle:"L", cantidad:1 },
  { color:"Rojo", talle:"S", cantidad:1 }
];
const sale = {
  id:"one", cantidad:1, fechaVenta:date, precioVenta:20000, precioVentaCurrency:"ARS", color:"Negro", talle:"M"
};
const lot = {
  id:"shorts", nombre:"Shorts", fechaCompra:date, costo:100000, costoCurrency:"ARS",
  gastosLogisticos:0, cantidad:5, estado:"inventario", variantes, ventas:[]
};
const left = value => plain(finance.variantStock(value).items.map(item => item.quedan));

function parse(rentabilidad) {
  return sandbox.GastosStorage.parseBackup(JSON.stringify({
    version:2, exportDate:date, settings:{defaultRateType:"venta", alwaysVentaDefault:true},
    gastos:[], eventos:[], fechasImp:[], methods:[], rates:{}, rentabilidad, ingresos:[]
  }));
}

test("sales reduce only their own colour and size, and undoing them restocks it", () => {
  assert.deepEqual(left(lot), [2,1,1]);
  assert.equal(finance.variantStock(lot).sinDetallar, 1);
  const sold = finance.normalizeLot({ ...lot, ventas:[sale] });
  assert.deepEqual(left(sold), [1,1,1]);
  assert.equal(finance.variantStock(sold).sinDetallar, 1);
  assert.deepEqual(left(finance.normalizeLot({ ...sold, ventas:[] })), [2,1,1]);
});

test("a sale without details uses the units that were not detailed", () => {
  const { color, talle, ...unknown } = sale;
  const stock = finance.variantStock({ ...lot, ventas:[unknown] });
  assert.deepEqual(plain(stock.items.map(item => item.quedan)), [2,1,1]);
  assert.equal(stock.sinDetallar, 0);
  assert.equal(finance.variantStock({ ...lot, ventas:[{ ...unknown, cantidad:2 }] }).sinDetallar, -1);
});

test("names match regardless of case, accents and spacing", () => {
  assert.equal(finance.variantKey({ color:" MARRON ", talle:"xl" }), finance.variantKey({ color:"Marrón", talle:"XL" }));
  assert.notEqual(finance.variantKey({ color:"M" }), finance.variantKey({ talle:"M" }));
});

test("detailing the remaining units keeps the ones already sold", () => {
  const entries = [{ color:"negro", talle:"M", quedan:1 }, { color:"Rojo", talle:"S", quedan:3 }];
  const sales = [sale, { ...sale, id:"two", color:"Verde", talle:"L" }, { ...sale, id:"three", color:undefined, talle:undefined }];
  const result = finance.variantsFromStock(entries, sales);
  assert.deepEqual(plain(result), [
    { color:"negro", talle:"M", cantidad:2 }, { color:"Rojo", talle:"S", cantidad:3 }, { color:"Verde", talle:"L", cantidad:1 }
  ]);
  assert.deepEqual(left({ ...lot, cantidad:7, variantes:result, ventas:sales }), [1,3,0]);
});

test("backups keep the variants and lots without them stay unchanged", () => {
  const { variantes:_, ...simple } = lot;
  const entries = [{ ...lot, ventas:[sale] }, { ...simple, id:"simple" }];
  assert.deepEqual(plain(parse(entries).rentabilidad), entries);
});

test("backup validation rejects malformed, repeated and excessive variants", () => {
  const item = variantes[0];
  for (const bad of [
    null, {}, [null], [{ ...item, cantidad:0 }], [{ ...item, cantidad:1.5 }], [{ ...item, color:3 }],
    [{ color:"", talle:" ", cantidad:1 }], [item,item], [{ ...item, cantidad:6 }]
  ]) {
    assert.throws(() => parse([{ ...lot, variantes:bad }]), /rentabilidad 1, colores y talles/);
  }
});
