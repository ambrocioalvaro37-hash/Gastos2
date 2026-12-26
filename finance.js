"use strict";

const GastosFinance = (() => {
  const currencies = ["ARS", "USD"];

  function isPositive(value) {
    return Number.isFinite(value) && value > 0;
  }

  function roundMoney(value) {
    if (!Number.isFinite(value)) return null;
    if (Math.abs(value) > Number.MAX_SAFE_INTEGER / 100) return value;
    const rounded = Math.round((Math.abs(value) + Number.EPSILON) * 100) / 100;
    return value < 0 && rounded !== 0 ? -rounded : rounded;
  }

  function convert(amount, currency, quote) {
    if (!isPositive(amount) || !currencies.includes(currency)) {
      return { ars: null, usd: null };
    }

    const rate = quote?.usado_valor;
    if (currency === "ARS") {
      return { ars: amount, usd: isPositive(rate) ? roundMoney(amount / rate) : null };
    }
    return { ars: isPositive(rate) ? roundMoney(amount * rate) : null, usd: amount };
  }

  function normalizeAmounts(amount, currency, ars, usd, quote, previousReview) {
    const frozen = isPositive(quote?.usado_valor) ? quote : null;
    const amounts = convert(amount, currency, frozen);
    if (frozen || !isPositive(amount) || !currencies.includes(currency)) {
      return { ...amounts, frozen, needsReview: false };
    }

    const isARS = currency === "ARS";
    const storedEquivalent = isARS ? usd : ars;
    // Older USD records could store the same number in the ARS field without a quote.
    const copiedUSD = !isARS && storedEquivalent === amount;
    if (isPositive(storedEquivalent) && !copiedUSD) {
      amounts[isARS ? "usd" : "ars"] = storedEquivalent;
      return { ...amounts, frozen, needsReview: false };
    }
    return {
      ...amounts,
      frozen,
      needsReview: previousReview === true || storedEquivalent != null
    };
  }

  function normalizeTransaction(record) {
    const { ars, usd, frozen, conversionNeedsReview, ...original } = record;
    const amounts = normalizeAmounts(original.amount, original.currency, ars, usd, frozen, conversionNeedsReview);
    const normalized = { ...original, ars: amounts.ars, usd: amounts.usd, frozen: amounts.frozen };
    if (amounts.needsReview) normalized.conversionNeedsReview = true;
    return normalized;
  }

  function normalizeExpense(record) {
    return normalizeTransaction(record);
  }

  function normalizeIncome(record) {
    return normalizeTransaction({ ...record, currency: record.currency || "ARS" });
  }

  function profit(costArs, saleArs, logistics = 0) {
    if (!Number.isFinite(costArs) || costArs < 0 || !isPositive(saleArs) || !Number.isFinite(logistics)) {
      return { gananciaNetaArs: null, margenPct: null };
    }
    const net = roundMoney(saleArs - costArs - logistics);
    return { gananciaNetaArs: net, margenPct: net === null ? null : roundMoney((net / saleArs) * 100) };
  }

  function normalizePurchase(record) {
    const { costoArs, costoUsd, costoFrozen, costoNeedsReview, ...original } = record;
    const buy = normalizeAmounts(original.costo, original.costoCurrency, costoArs, costoUsd, costoFrozen, costoNeedsReview);
    const normalized = { ...original, costoArs: buy.ars, costoUsd: buy.usd, costoFrozen: buy.frozen };
    if (buy.needsReview) normalized.costoNeedsReview = true;
    return normalized;
  }

  function normalizeSale(record, cost, sold = true) {
    const {
      precioVentaArs, precioVentaUsd, precioVentaFrozen, precioVentaNeedsReview,
      gananciaNetaArs, margenPct, ...original
    } = record;
    const sell = sold
      ? normalizeAmounts(original.precioVenta, original.precioVentaCurrency, precioVentaArs, precioVentaUsd, precioVentaFrozen, precioVentaNeedsReview)
      : { ars: null, usd: null, frozen: null, needsReview: false };
    const normalized = {
      ...original,
      precioVentaArs: sell.ars,
      precioVentaUsd: sell.usd,
      precioVentaFrozen: sell.frozen,
      ...profit(cost.costoArs, sell.ars, cost.gastosLogisticos ?? 0)
    };
    if (sell.needsReview) normalized.precioVentaNeedsReview = true;
    return normalized;
  }

  function normalizeRent(record) {
    const purchase = normalizePurchase(record);
    return normalizeSale(purchase, purchase, record.estado === "vendido");
  }

  function checkQuantity(quantity) {
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error("La cantidad debe ser un entero positivo.");
  }

  function lotShare(lot, cantidad, offset = 0) {
    checkQuantity(lot.cantidad);
    checkQuantity(cantidad);
    if (!Number.isSafeInteger(offset) || offset < 0 || cantidad > lot.cantidad - offset) {
      throw new Error("No hay suficientes unidades en stock.");
    }
    const units = BigInt(lot.cantidad);
    // Subtract rounded cumulative costs so the final sale uses every remaining cent.
    function share(value) {
      if (!Number.isFinite(value)) return null;
      const cents = minorUnits(value);
      const half = cents < 0n ? -(units / 2n) : units / 2n;
      const through = count => (cents * BigInt(count) + half) / units;
      return fromMinorUnits(through(offset + cantidad) - through(offset));
    }
    return {
      costo: share(lot.costo), costoArs: share(lot.costoArs), costoUsd: share(lot.costoUsd),
      gastosLogisticos: share(lot.gastosLogisticos ?? 0)
    };
  }

  function normalizeLot(record) {
    const {
      cantidad = 1, estado, ventas, fechaVenta, precioVenta, precioVentaCurrency,
      precioVentaArs, precioVentaUsd, precioVentaFrozen, precioVentaNeedsReview,
      gananciaNetaArs, margenPct, ...purchase
    } = record;
    checkQuantity(cantidad);
    const lot = normalizePurchase({ ...purchase, cantidad });
    let sales = ventas;
    if (sales === undefined) {
      sales = estado === "vendido" ? [{
        id: lot.id, cantidad: 1, fechaVenta, precioVenta, precioVentaCurrency,
        precioVentaArs, precioVentaUsd, precioVentaFrozen, precioVentaNeedsReview
      }] : [];
    }
    if (!Array.isArray(sales)) throw new Error("Las ventas del lote no son válidas.");
    let sold = 0;
    lot.ventas = sales.map(sale => {
      const parte = lotShare(lot, sale.cantidad, sold);
      sold += sale.cantidad;
      return normalizeSale({ ...sale, parte }, parte);
    });
    lot.estado = sold === cantidad ? "vendido" : "inventario";
    return lot;
  }

  // Compares «Marrón» and «marron » as the same colour or size.
  function variantKey({ color, talle }) {
    return [color, talle].map(value => (value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .trim().replace(/\s+/g, " ").toLowerCase()).join("\n");
  }

  // Each variant keeps the units bought. What is left comes from the sales, so undoing one restocks it.
  function variantStock(lot) {
    const soldByVariant = new Map();
    let left = lot.cantidad;
    for (const sale of lot.ventas) {
      const key = variantKey(sale);
      soldByVariant.set(key, (soldByVariant.get(key) ?? 0) + sale.cantidad);
      left -= sale.cantidad;
    }
    const items = (lot.variantes ?? []).map(({ color, talle, cantidad }) => {
      const key = variantKey({ color, talle });
      const quedan = Math.max(0, cantidad - (soldByVariant.get(key) ?? 0));
      left -= quedan;
      return { color, talle, cantidad, key, quedan };
    });
    // Negative when the variants list more units than the lot has.
    return { items, sinDetallar: left };
  }

  function variantsFromStock(entries, sales) {
    const variants = new Map();
    const add = ({ color = "", talle = "" }, cantidad) => {
      const key = variantKey({ color, talle });
      if (!variants.has(key)) variants.set(key, { color, talle, cantidad: 0 });
      variants.get(key).cantidad += cantidad;
    };
    for (const entry of entries) add(entry, entry.quedan);
    for (const sale of sales) if (sale.color || sale.talle) add(sale, sale.cantidad);
    return [...variants.values()].filter(variant => variant.cantidad > 0);
  }

  // A link can prepare the first sale of a matching ARS lot, never modify it.
  function saleDraft(params, lots, incomes) {
    const { producto, compra, fecha, descripcion } = params;
    const quantity = Number(params.cantidad);
    const price = Number(params.precio);
    const money = value => /^\d+(?:\.\d{1,2})?$/.test(value) && Number.isSafeInteger(Math.round(Number(value) * 100));
    if (!producto?.trim() || !descripcion?.trim() || descripcion.length > 200 ||
        !isCivilDate(compra) || !isCivilDate(fecha) || fecha < compra ||
        !/^\d+$/.test(params.cantidad) || !money(params.costo) || !money(params.logistica) ||
        !money(params.precio) || price <= 0) {
      throw new Error("Revisá los datos del enlace de venta.");
    }
    checkQuantity(quantity);
    const name = value => value.trim().replace(/\s+/g, " ").toLowerCase();
    const matches = lots.filter(lot => name(lot.nombre) === name(producto) &&
      lot.fechaCompra === compra && lot.costoCurrency === "ARS" &&
      lot.costo === Number(params.costo) && (lot.gastosLogisticos ?? 0) === Number(params.logistica));
    if (!matches.length) throw new Error("No encontré la compra. Abrí el enlace en el navegador donde guardaste el lote.");
    if (matches.length > 1) throw new Error("Hay varios lotes iguales. Elegí el correcto en Inventario.");
    const original = matches[0];
    if (original.ventas.length) throw new Error("El lote ya tiene ventas. Revisá la sección Vendidos para evitar duplicados.");
    if (original.cantidad !== 1 && original.cantidad !== quantity) {
      throw new Error("La cantidad del lote difiere de la del enlace. Revisá tu inventario.");
    }
    return {
      original, lot: normalizeLot({ ...original, cantidad: quantity }),
      date: fecha, price, description: descripcion.trim(),
      addIncome: !incomes.some(i => i.currency === "ARS" && i.date === fecha && i.amount === price)
    };
  }

  function totalsByCurrency(extra = {}) {
    return Object.fromEntries(currencies.map(currency => [currency, { income: 0, expenses: 0, balance: 0, ...extra }]));
  }

  function monthly(gastos, ingresos, month) {
    const original = totalsByCurrency();
    const equivalent = totalsByCurrency({ pendingIncome: 0, pendingExpenses: 0, knownIncome: 0, knownExpenses: 0 });
    const groups = [
      { records: gastos, normalize: normalizeExpense, total: "expenses", pending: "pendingExpenses", known: "knownExpenses" },
      { records: ingresos, normalize: normalizeIncome, total: "income", pending: "pendingIncome", known: "knownIncome" }
    ];

    for (const { records, normalize, total, pending, known } of groups) {
      for (const record of records) {
        if (typeof record.date !== "string" || !record.date.startsWith(`${month}-`)) continue;
        const movement = normalize(record);
        if (!isPositive(movement.amount) || !currencies.includes(movement.currency)) continue;
        original[movement.currency][total] += movement.amount;
        for (const currency of currencies) {
          const amount = movement[currency.toLowerCase()];
          if (amount === null) equivalent[currency][pending]++;
          else {
            equivalent[currency][total] += amount;
            equivalent[currency][known]++;
          }
        }
      }
    }

    for (const totals of [...Object.values(original), ...Object.values(equivalent)]) {
      totals.income = roundMoney(totals.income);
      totals.expenses = roundMoney(totals.expenses);
      totals.balance = totals.income === null || totals.expenses === null
        ? null
        : roundMoney(totals.income - totals.expenses);
    }
    return { original, equivalent };
  }

  function minorUnits(amount) {
    const rounded = roundMoney(amount);
    const whole = Math.trunc(rounded);
    return BigInt(whole) * 100n + BigInt(Math.round((rounded - whole) * 100));
  }

  function fromMinorUnits(cents) {
    const total = Number(cents / 100n) + Number(cents % 100n) / 100;
    return Number.isFinite(total) ? total : null;
  }

  function isCivilDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
  }

  function historicalBlueQuote(rows, date, type) {
    if (!isCivilDate(date) || (type !== "compra" && type !== "venta")) return null;
    const observations = Array.isArray(rows) ? rows : [rows];
    let lastDate = "";
    let selected = null;
    for (const row of observations) {
      if (row?.casa !== "blue" || !isCivilDate(row.fecha) || !isPositive(row.compra) || !isPositive(row.venta)) continue;
      if (row.fecha > lastDate) lastDate = row.fecha;
      if (row.fecha <= date && (!selected || row.fecha >= selected.fecha)) selected = row;
    }
    // A series that ends before the requested day cannot establish that day's rate.
    if (!selected || date > lastDate) return null;
    return {
      fuente: "argentinadatos",
      fechaActualizacion: selected.fecha,
      usado_tipo: type,
      usado_valor: selected[type],
      blue_compra: selected.compra,
      blue_venta: selected.venta
    };
  }

  function nativeTotalsByDate(gastos, ingresos, through, from = "") {
    const totals = Object.fromEntries(currencies.map(currency => [currency, { income: 0n, expenses: 0n }]));
    if (!isCivilDate(through)) return totals;
    const groups = [
      { records: gastos, field: "expenses" },
      { records: ingresos, field: "income", defaultCurrency: "ARS" }
    ];
    for (const { records, field, defaultCurrency } of groups) {
      for (const record of records) {
        const { amount, date } = record;
        const currency = record.currency || defaultCurrency;
        if (!currencies.includes(currency) || !Number.isFinite(amount)) continue;
        if (!isCivilDate(date) || date < from || date > through) continue;
        totals[currency][field] += minorUnits(amount);
      }
    }
    return totals;
  }

  function netByDate(gastos, ingresos, currency, from, through) {
    const totals = nativeTotalsByDate(gastos, ingresos, through, from)[currency];
    return (totals?.income ?? 0n) - (totals?.expenses ?? 0n);
  }

  function balanceOnDate(gastos, ingresos, currency, date) {
    return fromMinorUnits(netByDate(gastos, ingresos, currency, date, date));
  }

  function availableMoney(gastos, ingresos, anchors, today) {
    return Object.fromEntries(currencies.map(currency => {
      const anchor = anchors?.[currency];
      if (!anchor || anchor.date > today) return [currency, null];
      const net = netByDate(gastos, ingresos, currency, anchor.date, today);
      // The real balance already includes the entries recorded when it was set.
      const cents = minorUnits(anchor.amount) + net - minorUnits(anchor.recorded);
      return [currency, fromMinorUnits(cents)];
    }));
  }

  function accumulated(gastos, ingresos, today) {
    const totals = nativeTotalsByDate(gastos, ingresos, today);
    return Object.fromEntries(currencies.map(currency => {
      const { income, expenses } = totals[currency];
      return [currency, {
        income: fromMinorUnits(income),
        expenses: fromMinorUnits(expenses),
        balance: fromMinorUnits(income - expenses)
      }];
    }));
  }

  return Object.freeze({
    convert, normalizeExpense, normalizeIncome, normalizeRent, normalizeLot, lotShare, saleDraft, profit, monthly,
    variantKey, variantStock, variantsFromStock,
    balanceOnDate, availableMoney, accumulated, historicalBlueQuote
  });
})();
