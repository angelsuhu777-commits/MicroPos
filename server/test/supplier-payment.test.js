import test from "node:test";
import assert from "node:assert/strict";
import { decimalToUnits, unitsToDecimal } from "../src/ledger.js";
import { recordSupplierPayment, samePaymentRequest } from "../src/supplier-payment.js";

const supplierId = "11111111-1111-4111-8111-111111111111";
const purchaseId = "22222222-2222-4222-8222-222222222222";
const organizationId = "33333333-3333-4333-8333-333333333333";

function createClient(options = {}) {
  const supplierOrganizationId = options.supplierOrganizationId || organizationId;
  const purchase = options.purchase === undefined
    ? { id: purchaseId, total: "100.0000", paid_total: "0.0000" }
    : options.purchase;
  const payments = [];
  const client = {
    payments,
    purchase,
    async query(sql, values) {
      if (sql.startsWith("select id from suppliers where")) {
        return supplierOrganizationId === values[1]
          ? { rowCount: 1, rows: [{ id: supplierId }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.startsWith("select * from supplier_payments where")) {
        const found = payments.find((payment) =>
          payment.organization_id === values[0] && payment.idempotency_key === values[1]
        );
        return { rowCount: found ? 1 : 0, rows: found ? [found] : [] };
      }
      if (sql.startsWith("select id,total,paid_total from suppliers_purchases")) {
        if (!purchase || purchase.id !== values[0] || values[1] !== organizationId || values[2] !== supplierId) {
          return { rowCount: 0, rows: [] };
        }
        return { rowCount: 1, rows: [purchase] };
      }
      if (sql.startsWith("select s.opening_balance")) {
        const purchaseRemaining = purchase
          ? decimalToUnits(purchase.total) - decimalToUnits(purchase.paid_total)
          : 0n;
        const unallocated = payments
          .filter((payment) => payment.purchase_id === null)
          .reduce((sum, payment) => sum + decimalToUnits(payment.amount), 0n);
        const outstanding = decimalToUnits(options.openingBalance || "0")
          + purchaseRemaining
          - unallocated;
        return { rowCount: 1, rows: [{ outstanding: unitsToDecimal(outstanding) }] };
      }
      if (sql.startsWith("insert into supplier_payments")) {
        const payment = {
          id: "payment-" + (payments.length + 1),
          organization_id: values[0],
          supplier_id: values[1],
          purchase_id: values[2],
          amount: values[3],
          payment_date: values[4] ? new Date(values[4] + "T00:00:00") : new Date(2026, 2, 1),
          method: values[5],
          reference: values[6],
          idempotency_key: values[7],
          created_by: values[8]
        };
        payments.push(payment);
        return { rowCount: 1, rows: [payment] };
      }
      if (sql.startsWith("update suppliers_purchases set paid_total=")) {
        const nextPaid = decimalToUnits(purchase.paid_total) + decimalToUnits(values[0]);
        if (nextPaid > decimalToUnits(purchase.total)) return { rowCount: 0, rows: [] };
        purchase.paid_total = unitsToDecimal(nextPaid);
        return { rowCount: 1, rows: [{ paid_total: purchase.paid_total }] };
      }
      throw new Error("Unexpected query: " + sql);
    }
  };
  return client;
}

function request(overrides = {}) {
  return {
    organization_id: organizationId,
    supplier_id: supplierId,
    purchase_id: purchaseId,
    amount: "40.0000",
    payment_date: "2026-03-01",
    method: "bank",
    reference: null,
    idempotency_key: "payment-key-0001",
    created_by: "user-1",
    ...overrides
  };
}

test("records partial then full supplier payments and updates paid_total", async () => {
  const client = createClient();
  const partial = await recordSupplierPayment(client, request());
  assert.equal(partial.payment.amount, "40.0000");
  assert.equal(client.purchase.paid_total, "40.0000");

  const full = await recordSupplierPayment(client, request({
    amount: "60.0000",
    idempotency_key: "payment-key-0002"
  }));
  assert.equal(full.payment.amount, "60.0000");
  assert.equal(client.purchase.paid_total, "100.0000");
  assert.equal(client.payments.length, 2);
});

test("returns the original payment for a duplicate request without increasing paid_total", async () => {
  const client = createClient();
  const first = await recordSupplierPayment(client, request());
  const duplicate = await recordSupplierPayment(client, request());

  assert.equal(duplicate.idempotent, true);
  assert.equal(duplicate.payment.id, first.payment.id);
  assert.equal(client.purchase.paid_total, "40.0000");
  assert.equal(client.payments.length, 1);
});

test("matches equivalent Date and ISO payment dates for idempotency", () => {
  const payment = {
    ...request(),
    payment_date: new Date(2026, 2, 1)
  };
  assert.equal(samePaymentRequest(payment, request()), true);
  assert.equal(samePaymentRequest(payment, request({ payment_date: "2026-03-02" })), false);
});

test("rejects an idempotency replay with a different payment date", async () => {
  const client = createClient();
  await recordSupplierPayment(client, request());

  await assert.rejects(
    recordSupplierPayment(client, request({ payment_date: "2026-03-02" })),
    { code: "IDEMPOTENCY_CONFLICT" }
  );
  assert.equal(client.purchase.paid_total, "40.0000");
  assert.equal(client.payments.length, 1);
});

test("rejects overpayment and cross-organization supplier access", async () => {
  const client = createClient();
  await assert.rejects(
    recordSupplierPayment(client, request({ amount: "100.0001" })),
    { code: "OVERPAYMENT" }
  );

  const foreignClient = createClient({ supplierOrganizationId: "44444444-4444-4444-8444-444444444444" });
  await assert.rejects(
    recordSupplierPayment(foreignClient, request()),
    { code: "SUPPLIER_NOT_FOUND" }
  );
});
