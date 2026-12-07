const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const financeSource = readFileSync(path.join(__dirname, "../finance.js"), "utf8");
const { balanceOnDate, availableMoney, accumulated } = vm.runInNewContext(`${financeSource}\nGastosFinance`);
const date = "2026-12-05";
const today = "2026-12-07";

test("uses the original currency and an exact civil date to record the opening net", () => {
  const expenses = [
    { date, currency: "ARS", amount: 0.2 },
    { date, currency: "ARS", amount: 0.1 },
    { date, currency: "USD", amount: 2, ars: 2000 },
    { date: "2026-12-04", currency: "ARS", amount: 100 }
  ];
  const income = [
    { date, amount: 0.3 },
    { date, currency: "USD", amount: 10.19, ars: 10190 }
  ];
  assert.equal(balanceOnDate(expenses, income, "ARS", date), 0);
  assert.equal(balanceOnDate(expenses, income, "USD", date), 8.19);
  assert.equal(balanceOnDate(expenses, income, "ARS", today), 0);
});

test("does not count anchor-day history twice or count older and future records", () => {
  const expenses = [
    { date, currency: "ARS", amount: 50.1 },
    { date: "2026-12-04", currency: "ARS", amount: 100 },
    { date: today, currency: "ARS", amount: 10.2 },
    { date: "2026-12-08", currency: "ARS", amount: 100 }
  ];
  const income = [{ date, currency: "ARS", amount: 100.05 }];
  const anchors = {
    ARS: { date, amount: 150.01, recorded: balanceOnDate(expenses, income, "ARS", date) },
    USD: null
  };
  assert.deepEqual({ ...availableMoney(expenses, income, anchors, today) }, { ARS: 139.81, USD: null });
});

test("applies additions, edits and deletions on the opening date, including negative balances", () => {
  const expenses = [{ date, currency: "USD", amount: 1.2 }];
  const income = [{ date, currency: "USD", amount: 0.25 }];
  const anchors = {
    ARS: { date: "2026-12-08", amount: 10, recorded: 0 },
    USD: { date, amount: -0.1, recorded: balanceOnDate(expenses, income, "USD", date) }
  };
  assert.deepEqual({ ...availableMoney(expenses, income, anchors, today) }, { ARS: null, USD: -0.1 });
  assert.equal(availableMoney(expenses, [], anchors, today).USD, -0.35);
  assert.equal(availableMoney([{ ...expenses[0], amount: 1.3 }], income, anchors, today).USD, -0.2);
  assert.equal(availableMoney(expenses, [...income, { date, currency: "USD", amount: 0.3 }], anchors, today).USD, 0.2);
});

test("accumulates original-currency movements across months through today", () => {
  const expenses = [
    { date: "2026-11-30", currency: "ARS", amount: 25, usd: 3 },
    { date: today, currency: "ARS", amount: 0.1 },
    { date, currency: "USD", amount: 7.25, ars: 7250 },
    { date: "2026-12-08", currency: "USD", amount: 99 }
  ];
  const income = [
    { date: "2026-11-10", amount: 200 },
    { date: today, currency: "ARS", amount: 0.3 },
    { date: "2026-11-21", currency: "USD", amount: 5, ars: 5000 },
    { date: "2026-12-08", currency: "ARS", amount: 99 }
  ];
  const totals = accumulated(expenses, income, today);
  assert.deepEqual({ ...totals.ARS }, { income: 200.3, expenses: 25.1, balance: 175.2 });
  assert.deepEqual({ ...totals.USD }, { income: 5, expenses: 7.25, balance: -2.25 });
});

test("recalculates historical adjustments to the cent and ignores invalid entries", () => {
  const expense = { date: "2026-11-01", currency: "ARS", amount: 0.1 };
  const refund = { date, currency: "ARS", amount: -0.01 };
  const income = [{ date, currency: "ARS", amount: 0.2 }];
  const invalid = [
    { date: "2026-11-31", currency: "ARS", amount: 20 },
    { date: "2026-12-01T00:00:00Z", currency: "ARS", amount: 30 },
    { date, currency: "EUR", amount: 40 },
    { date, currency: "ARS", amount: Number.POSITIVE_INFINITY }
  ];
  assert.deepEqual({ ...accumulated([expense, refund, ...invalid], income, today).ARS },
    { income: 0.2, expenses: 0.09, balance: 0.11 });

  const edited = { ...expense, amount: 0.2 };
  assert.equal(accumulated([edited, refund], income, today).ARS.balance, 0.01);
  assert.equal(accumulated([refund], income, today).ARS.balance, 0.21);
});
