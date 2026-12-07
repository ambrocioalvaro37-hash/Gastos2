const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const financeSource = readFileSync(path.join(__dirname, "../finance.js"), "utf8");
const { historicalBlueQuote } = vm.runInNewContext(`${financeSource}\nGastosFinance`);
const friday = { casa: "blue", fecha: "2024-03-01", compra: 1030, venta: 1050 };
const saturday = { ...friday, fecha: "2024-03-02" };
const sunday = { ...friday, fecha: "2024-03-03" };
const monday = { casa: "blue", fecha: "2024-03-04", compra: 995, venta: 1015 };

test("returns a frozen snapshot for an exact day, including published weekend rows", () => {
  const quote = historicalBlueQuote([monday, sunday, friday, saturday], "2024-03-02", "venta");
  assert.deepEqual({ ...quote }, {
    fuente: "argentinadatos",
    fechaActualizacion: "2024-03-02",
    usado_tipo: "venta",
    usado_valor: 1050,
    blue_compra: 1030,
    blue_venta: 1050
  });
  assert.equal(historicalBlueQuote(saturday, saturday.fecha, "compra").usado_valor, 1030);
});

test("uses the latest valid earlier observation for a gap within the series", () => {
  const rows = [
    monday,
    { ...friday, fecha: "2024-03-03", casa: "oficial" },
    { ...friday, fecha: "2024-03-03", compra: 0 },
    { ...friday, fecha: "2024-03-03", venta: "1050" },
    friday,
    saturday,
    { ...saturday, compra: 1031 }
  ];
  const quote = historicalBlueQuote(rows, "2024-03-03", "compra");
  assert.equal(quote.fechaActualizacion, "2024-03-02");
  assert.equal(quote.usado_valor, 1031);
});

test("does not select a quote outside observed coverage or for invalid inputs", () => {
  const rows = [friday, monday, { ...monday, fecha: "2024-03-05", compra: null }];
  assert.equal(historicalBlueQuote(rows, "2024-02-29", "venta"), null);
  assert.equal(historicalBlueQuote(rows, "2024-03-05", "venta"), null);
  assert.equal(historicalBlueQuote(rows, "2024-02-30", "venta"), null);
  assert.equal(historicalBlueQuote(rows, friday.fecha, "manual"), null);
  assert.equal(historicalBlueQuote(null, friday.fecha, "venta"), null);
});
