const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const sandbox = vm.createContext({ structuredClone, Blob, atob, btoa, addEventListener() {} });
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

// JPEG de un canvas de 1 × 1.
const jpeg = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJUAB//Z";
const bytes = Buffer.from(jpeg.split(",")[1],"base64");

test("a backup embeds JPEG photos without changing the local lot or duplicating them per sale", async () => {
  const original = parse([lot],[income]);
  const photo = {id:"a",blob:new Blob([bytes],{type:"image/jpeg"})};
  original.rentabilidad[0].fotos = [photo];
  const {exportPhotos,parseBackup} = sandbox.GastosStorage;
  const exported = await exportPhotos(original);
  assert.equal(original.rentabilidad[0].fotos[0],photo);
  const restored = parseBackup(JSON.stringify(exported));
  assert.deepEqual(restored.rentabilidad,[{...lot,fotos:[jpeg]}]);
  assert.deepEqual(restored.ingresos,[income]);
  assert.equal(JSON.stringify(await exportPhotos(restored)),JSON.stringify(restored));
});

test("legacy products and lots accept empty galleries and up to twelve photos", () => {
  assert.equal(sandbox.GastosStorage.photoLimit,12);
  const fotos = Array(12).fill(jpeg);
  for(const version of [1,2]){
    const entries = [{...product,fotos:[]},{...lot,id:"partial",fotos}];
    assert.deepEqual(parse(entries,[],version).rentabilidad,entries);
  }
});

test("backup validation rejects external URLs, invalid JPEGs, excessive dimensions, sizes and counts", () => {
  const wide = Buffer.from(bytes);
  wide.writeUInt16BE(1281,wide.indexOf(Buffer.from([0xff,0xc0]))+7);
  const prefix = "data:image/jpeg;base64,";
  for(const fotos of [
    null, jpeg, [null], [{}], ["https://example.org/x.jpg"], ["blob:test"], [jpeg+"!"],
    ["data:image/svg+xml;base64,PHN2Zy8+"], [prefix+"bm90LWEtanBlZw=="], [jpeg.slice(0,-4)],
    [prefix+wide.toString("base64")], [prefix+"A".repeat(409604)], Array(13).fill(jpeg)
  ]){
    assert.throws(() => parse([{...lot,fotos}]),/rentabilidad 1, fotos/);
  }
});

test("a backup keeps one photo per color and rejects malformed ones", async () => {
  const original = parse([lot]);
  const photo = {id:"black",blob:new Blob([bytes],{type:"image/jpeg"})};
  original.rentabilidad[0].fotosColor = [{color:"Negro",foto:photo}];
  const exported = await sandbox.GastosStorage.exportPhotos(original);
  const restored = sandbox.GastosStorage.parseBackup(JSON.stringify(exported));
  assert.equal(original.rentabilidad[0].fotosColor[0].foto,photo);
  assert.deepEqual(restored.rentabilidad,[{...lot,fotosColor:[{color:"Negro",foto:jpeg}]}]);
  const entry = {color:"Negro",foto:jpeg};
  for(const fotosColor of [
    null, {}, [null], [{color:"Negro"}], [{color:" ",foto:jpeg}], [{color:3,foto:jpeg}], [entry,entry],
    [{color:"Negro",foto:"https://example.org/x.jpg"}], ["a","b","c","d","e"].map(color => ({color,foto:jpeg}))
  ]){
    assert.throws(() => parse([{...lot,fotosColor}]),/rentabilidad 1, fotos por color/);
  }
});

test("a backup keeps how a photo was moved and zoomed without cropping it", async () => {
  const encuadre = {x:0.25,y:1,zoom:2.5};
  const photo = {id:"black",blob:new Blob([bytes],{type:"image/jpeg"}),encuadre};
  const original = parse([lot]);
  original.rentabilidad[0].fotosColor = [{color:"Negro",foto:photo}];
  original.rentabilidad[0].ventas[0].foto = photo;
  const exported = await sandbox.GastosStorage.exportPhotos(original);
  const framed = {jpeg,encuadre};
  const restored = sandbox.GastosStorage.parseBackup(JSON.stringify(exported));
  assert.deepEqual(restored.rentabilidad,[{...lot,fotosColor:[{color:"Negro",foto:framed}],ventas:[{...sale,foto:framed}]}]);
  assert.equal(JSON.stringify(await sandbox.GastosStorage.exportPhotos(restored)),JSON.stringify(restored));
  for(const foto of [
    {jpeg}, {encuadre}, {...framed,extra:1}, {jpeg:"https://example.org/x.jpg",encuadre}, {jpeg,encuadre:null},
    {jpeg,encuadre:{x:0,y:0}}, {jpeg,encuadre:{...encuadre,x:-1}}, {jpeg,encuadre:{...encuadre,y:"1"}},
    {jpeg,encuadre:{...encuadre,zoom:0.5}}, {jpeg,encuadre:{...encuadre,zoom:5}}
  ]){
    assert.throws(() => parse([{...lot,fotosColor:[{color:"Negro",foto}]}]),/rentabilidad 1, fotos por color/);
  }
});

test("a sale may have a photo, color and size even when its lot has no gallery", async () => {
  const entry = {...sale,color:"Negro",talle:"L"};
  const original = parse([{...lot,ventas:[entry]}]);
  const photo = {id:"black",blob:new Blob([bytes],{type:"image/jpeg"})};
  original.rentabilidad[0].ventas[0].foto = photo;
  const exported = await sandbox.GastosStorage.exportPhotos(original);
  const restored = sandbox.GastosStorage.parseBackup(JSON.stringify(exported));
  assert.equal(original.rentabilidad[0].ventas[0].foto,photo);
  assert.deepEqual(restored.rentabilidad,[{...lot,ventas:[{...entry,foto:jpeg}]}]);
});

test("two sales retain distinct images and variants alongside the product gallery", async () => {
  // Segundo JPEG de 1 × 1 con píxel blanco en vez de negro.
  const white = jpeg.replace("AJUAB//Z","AKpAB//Z");
  const entries = [
    {...sale,foto:jpeg,color:"Negro",talle:"M"},
    {...sale,id:"two",foto:white,color:"Blanco",talle:"XL"}
  ];
  const item = {...lot,fotos:[white,jpeg],ventas:entries};
  const original = parse([item],[income]);
  const {exportPhotos,parseBackup} = sandbox.GastosStorage;
  const exported = await exportPhotos(original);
  const restored = parseBackup(JSON.stringify(exported));
  assert.notEqual(white,jpeg);
  assert.deepEqual(restored.rentabilidad,[item]);
  assert.deepEqual(restored.ingresos,[income]);
  assert.deepEqual(original.rentabilidad,[item]);
});

test("backup validation rejects malformed sale photos, colors and sizes", () => {
  for(const changes of [
    {foto:null}, {foto:[]}, {foto:{id:"a",blob:{}}}, {foto:"https://example.org/x.jpg"},
    {foto:jpeg.slice(0,-4)}, {color:12}, {talle:false}
  ]){
    assert.throws(() => parse([{...lot,ventas:[{...sale,...changes}]}]),/rentabilidad 1, venta 1/);
  }
});
