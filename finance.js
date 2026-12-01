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

  function normalizeRent(record) {
    const {
      costoArs, costoUsd, costoFrozen, costoNeedsReview,
      precioVentaArs, precioVentaUsd, precioVentaFrozen, precioVentaNeedsReview,
      gananciaNetaArs, margenPct, ...original
    } = record;
    const buy = normalizeAmounts(original.costo, original.costoCurrency, costoArs, costoUsd, costoFrozen, costoNeedsReview);
    const sold = original.estado === "vendido";
    const sell = sold
      ? normalizeAmounts(original.precioVenta, original.precioVentaCurrency, precioVentaArs, precioVentaUsd, precioVentaFrozen, precioVentaNeedsReview)
      : { ars: null, usd: null, frozen: null, needsReview: false };
    const normalized = {
      ...original,
      costoArs: buy.ars,
      costoUsd: buy.usd,
      costoFrozen: buy.frozen,
      precioVentaArs: sell.ars,
      precioVentaUsd: sell.usd,
      precioVentaFrozen: sell.frozen,
      ...profit(buy.ars, sell.ars, original.gastosLogisticos ?? 0)
    };
    if (buy.needsReview) normalized.costoNeedsReview = true;
    if (sell.needsReview) normalized.precioVentaNeedsReview = true;
    return normalized;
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

  return Object.freeze({ convert, normalizeExpense, normalizeIncome, normalizeRent, profit, monthly });
})();
