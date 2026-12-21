const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sandbox = vm.createContext({ structuredClone, addEventListener() {} });
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "storage.js"), "utf8"), sandbox);
const date = "2026-01-15";
const product = {
  id:"batch", nombre:"Producto", fechaCompra:date, costo:100, costoCurrency:"USD",
  gastosLogisticos:200, estado:"inventario"
};
const sale = {
  id:"one", cantidad:1, fechaVenta:date, precioVenta:40000, precioVentaCurrency:"ARS",
  precioVentaFrozen:{ usado_tipo:"venta", usado_valor:1200 }, descripcion:"Talle S"
};
const lot = { ...product, cantidad:4, ventas:[sale] };
const income = {
  id:"income", date, amount:40000, currency:"ARS", description:sale.descripcion,
  loteId:lot.id, ventaId:sale.id
};

function backup(rentabilidad, ingresos=[], version=2) {
  return JSON.stringify({
    version, exportDate:date, settings:{defaultRateType:"venta", alwaysVentaDefault:true},
    gastos:[], eventos:[], fechasImp:[], methods:[], rates:{}, rentabilidad, ingresos
  });
}
function parse(...args) {
  return sandbox.GastosStorage.parseBackup(backup(...args));
}

test("flat inventory and sold products survive both backup versions unchanged", () => {
  const sold = {
    ...product, id:"sold", estado:"vendido", fechaVenta:date, precioVenta:100, precioVentaCurrency:"USD"
  };
  for (const version of [1,2]) {
    assert.deepEqual(parse([product,sold],[],version).rentabilidad, [product,sold]);
    assert.throws(() => parse([{...sold, precioVenta:null}],[],version), /rentabilidad/);
  }
});

test("v1 frozen purchase and sale quotes round-trip through v2 without modifying the input", () => {
  const costoFrozen = { tipo:"compra", valor:1000 };
  const precioVentaFrozen = { tipo:"venta", valor:1250 };
  const sold = {
    ...product, id:"sold", estado:"vendido", costoFrozen, fechaVenta:date,
    precioVenta:120, precioVentaCurrency:"USD", precioVentaFrozen
  };
  const partial = { ...lot, costoFrozen, ventas:[{...sale, precioVentaFrozen}] };
  const raw = backup([sold,partial],[],1);
  const input = vm.runInContext("JSON.parse",sandbox)(raw);
  const migrated = sandbox.GastosStorage.parseBackup(input).rentabilidad;
  assert.equal(JSON.stringify(input),raw);
  for (const item of migrated) {
    assert.deepEqual(item.costoFrozen, {...costoFrozen, usado_tipo:"compra", usado_valor:1000});
    const soldItem = item.ventas ? item.ventas[0] : item;
    assert.deepEqual(soldItem.precioVentaFrozen, {...precioVentaFrozen, usado_tipo:"venta", usado_valor:1250});
  }
  assert.deepEqual(parse(migrated).rentabilidad,migrated);
});

test("restores open, partial and completed lots with original quotes and linked income", () => {
  const open = { ...lot, id:"open", ventas:[] };
  const sold = {
    ...lot, id:"sold", estado:"vendido", ventas:[sale,{...sale,id:"two",cantidad:3,precioVentaFrozen:null}]
  };
  const parsed = parse([lot,open,sold],[income]);
  assert.deepEqual(parsed.rentabilidad,[lot,open,sold]);
  assert.deepEqual(parsed.ingresos,[income]);
});

test("rejects invalid lot quantities, inconsistent stock, duplicate and malformed sales", () => {
  for (const change of [
    {cantidad:undefined}, {ventas:undefined}, {ventas:null}, {estado:"vendido"}, {cantidad:1},
    {ventas:[sale,sale]}, {ventas:[sale,{...sale,id:"two",cantidad:4}]}, {precioVenta:1}
  ]) {
    assert.throws(() => parse([{...lot,...change}]), /rentabilidad/);
  }
  for (const cantidad of [null,0,-1,0.5,"1",Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(() => parse([{...lot,cantidad}]), /rentabilidad/);
    assert.throws(() => parse([{...lot,ventas:[{...sale,cantidad}]}]), /rentabilidad/);
  }
  for (const change of [
    {fechaVenta:"2026-02-30"}, {precioVenta:0}, {precioVentaCurrency:"EUR"}, {precioVentaFrozen:{}},
    {precioVentaArs:-1}, {descripcion:2}, {id:""}
  ]) {
    assert.throws(() => parse([{...lot, ventas:[{...sale,...change}]}]), /rentabilidad/);
  }
});

test("each linked income specifies one unique pair without requiring a lot in v1", () => {
  assert.deepEqual(parse(undefined,[income],1).ingresos,[income]);
  for (const change of [{loteId:undefined},{ventaId:undefined},{loteId:"bad id"},{ventaId:3}]) {
    assert.throws(() => parse([lot],[{...income,...change}]), /ingresos/);
  }
  assert.throws(() => parse([lot],[income,{...income,id:"second"}]), /ingresos/);
});
