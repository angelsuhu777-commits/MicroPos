import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { calculateLedger, normalizeLedgerDate, normalizePositiveAmount } from "../src/ledger.js";

test("calculates chronological running balances without floating-point rounding", () => {
  const transactions = calculateLedger([
    {
      transaction_id: "return",
      transaction_type: "sales_return",
      transaction_date: "2026-03-03",
      debit: "0",
      credit: "0.1001"
    },
    {
      transaction_id: "opening",
      transaction_type: "opening_balance",
      transaction_date: "2026-03-01",
      debit: "900719925474099.0000",
      credit: "0"
    },
    {
      transaction_id: "payment",
      transaction_type: "payment",
      transaction_date: "2026-03-02",
      debit: "0",
      credit: "0.0001"
    }
  ]);

  assert.deepEqual(transactions.map((entry) => entry.transaction_type), [
    "opening_balance",
    "payment",
    "sales_return"
  ]);
  assert.equal(transactions.at(-1).running_balance, "900719925474098.8998");
});

test("normalizes Date objects and ISO dates and sorts by timestamp then ID", () => {
  assert.equal(normalizeLedgerDate(new Date(2026, 2, 2)), "2026-03-02");
  assert.equal(normalizeLedgerDate("2026-03-02"), "2026-03-02");
  assert.equal(normalizeLedgerDate("2026-02-30"), null);

  const transactions = calculateLedger([
    {
      transaction_id: "march-six",
      transaction_date: "2026-03-06",
      created_at: "2026-03-06T09:00:00.000Z",
      debit: "0",
      credit: "0"
    },
    {
      transaction_id: "tie-c",
      transaction_date: new Date(2026, 2, 2),
      created_at: new Date("2026-03-02T12:00:00.000Z"),
      debit: "0",
      credit: "0"
    },
    {
      transaction_id: "tie-b",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T12:00:00.000Z",
      debit: "0",
      credit: "0"
    },
    {
      transaction_id: "early",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T08:00:00.000Z",
      debit: "0",
      credit: "0"
    },
    {
      transaction_id: "tie-a",
      transaction_date: new Date(2026, 2, 2),
      created_at: new Date("2026-03-02T12:00:00.000Z"),
      debit: "0",
      credit: "0"
    }
  ]);

  assert.deepEqual(transactions.map((entry) => entry.transaction_id), [
    "early",
    "tie-a",
    "tie-b",
    "tie-c",
    "march-six"
  ]);
});

test("balances returned and refunded customer invoices in opposite directions", () => {
  const balanceFor = (entries) => calculateLedger(entries).at(-1).running_balance;
  const invoice = {
    transaction_date: "2026-03-01",
    created_at: "2026-03-01T09:00:00.000Z",
    debit: "100.0000",
    credit: "0"
  };
  const payment = {
    transaction_date: "2026-03-01",
    created_at: "2026-03-01T10:00:00.000Z",
    debit: "0",
    credit: "100.0000"
  };

  assert.equal(balanceFor([
    { ...invoice, transaction_id: "invoice-paid" },
    { ...payment, transaction_id: "payment-paid" }
  ]), "0.0000");
  assert.equal(balanceFor([
    { ...invoice, transaction_id: "invoice-partial" },
    { ...payment, transaction_id: "payment-partial", credit: "40.0000" }
  ]), "60.0000");
  assert.equal(balanceFor([
    { ...invoice, transaction_id: "invoice-partial-return" },
    { ...payment, transaction_id: "payment-partial-return", credit: "40.0000" },
    {
      transaction_id: "partial-return",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T09:00:00.000Z",
      debit: "0",
      credit: "40.0000"
    },
    {
      transaction_id: "partial-refund",
      transaction_type: "refund",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T09:01:00.000Z",
      debit: "40.0000",
      credit: "0"
    }
  ]), "60.0000");
  assert.equal(balanceFor([
    { ...invoice, transaction_id: "invoice-awaiting-refund" },
    { ...payment, transaction_id: "payment-awaiting-refund" },
    {
      transaction_id: "return-awaiting-refund",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T09:00:00.000Z",
      debit: "0",
      credit: "100.0000"
    }
  ]), "-100.0000");
  assert.equal(balanceFor([
    { ...invoice, transaction_id: "invoice-returned" },
    { ...payment, transaction_id: "payment-returned" },
    {
      transaction_id: "return",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T09:00:00.000Z",
      debit: "0",
      credit: "100.0000"
    },
    {
      transaction_id: "refund",
      transaction_type: "refund",
      transaction_date: "2026-03-02",
      created_at: "2026-03-02T09:01:00.000Z",
      debit: "100.0000",
      credit: "0"
    }
  ]), "0.0000");
});

test("customer ledger includes each completed refund once and excludes incomplete refunds", async () => {
  const source = await fs.readFile(new URL("../src/server.js", import.meta.url), "utf8");
  const routeStart = source.indexOf('app.get("/api/customers/:id/ledger"');
  const routeEnd = source.indexOf('app.get("/api/suppliers/:id/ledger"', routeStart);
  assert.notEqual(routeStart, -1);
  assert.notEqual(routeEnd, -1);

  const route = source.slice(routeStart, routeEnd);
  assert.match(route, /from returns r join invoices i on i\.id=r\.invoice_id and i\.organization_id=r\.organization_id where r\.organization_id=\$1 and r\.customer_id=\$2 and r\.status='completed'/);
  assert.match(route, /from refund_transactions rt join returns r on r\.id=rt\.return_id and r\.organization_id=rt\.organization_id/);
  assert.match(route, /r\.status='completed' and rt\.status='completed'/);
  assert.match(route, /'refund','Refund',rt\.amount,0::numeric/);
  assert.equal((route.match(/from refund_transactions rt/g) || []).length, 1);

  const refundStatus = /rt\.status='([^']+)'/.exec(route)?.[1];
  assert.equal(refundStatus, "completed");
  for (const status of ["pending", "cancelled", "failed"]) {
    assert.notEqual(status, refundStatus);
  }
});

test("customer payments and existing invoice payments reduce balances; advances can create credit", () => {
 const transactions=calculateLedger([
  {transaction_id:"invoice",transaction_type:"invoice",transaction_date:"2026-03-01",created_at:"2026-03-01T08:00:00.000Z",debit:"100.0000",credit:"0"},
  {transaction_id:"legacy-payment",transaction_type:"payment",transaction_date:"2026-03-01",created_at:"2026-03-01T09:00:00.000Z",debit:"0",credit:"20.0000"},
  {transaction_id:"customer-payment",transaction_type:"customer_payment",transaction_date:"2026-03-02",created_at:"2026-03-02T09:00:00.000Z",debit:"0",credit:"30.0000"},
  {transaction_id:"advance",transaction_type:"customer_payment",transaction_date:"2026-03-03",created_at:"2026-03-03T09:00:00.000Z",debit:"0",credit:"75.0000"}
 ]);
 assert.deepEqual(transactions.map(x=>x.running_balance),["100.0000","80.0000","50.0000","-25.0000"]);
});
test("customer ledger excludes draft and cancelled invoices",async()=>{
 const source=await fs.readFile(new URL("../src/server.js",import.meta.url),"utf8");
 const start=source.indexOf('app.get("/api/customers/:id/ledger"');
 const end=source.indexOf('app.post("/api/customers/:id/payments"',start);
 assert.notEqual(start,-1);assert.notEqual(end,-1);
 const route=source.slice(start,end);
 assert.ok(route.includes("i.status in ('issued','partially_paid','paid','refunded')"));
 assert.equal(route.includes("i.status<>'cancelled'"),false);
 assert.ok(route.includes("from customer_payments cp"));
 assert.ok(route.includes("from payments p join invoices i"));
});
test("normalizes exact positive amounts and rejects unsupported precision", () => {
  assert.equal(normalizePositiveAmount("00012.3400"), "12.3400");
  assert.equal(normalizePositiveAmount(12.34), "12.3400");
  assert.throws(() => normalizePositiveAmount("1.00001"), /Invalid NUMERIC/);
  assert.throws(() => normalizePositiveAmount(0), /positive/);
});
