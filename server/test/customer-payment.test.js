import test from "node:test";
import assert from "node:assert/strict";

import { decimalToUnits, unitsToDecimal } from "../src/ledger.js";
import {
  recordCustomerPayment,
  sameCustomerPaymentRequest
} from "../src/customer-payment.js";

const customerId = "11111111-1111-4111-8111-111111111111";
const otherCustomerId = "55555555-5555-4555-8555-555555555555";
const invoiceId = "22222222-2222-4222-8222-222222222222";
const organizationId = "33333333-3333-4333-8333-333333333333";
const otherOrganizationId = "44444444-4444-4444-8444-444444444444";

function createClient(options = {}) {
  const invoice = options.noInvoice
    ? null
    : {
        id: invoiceId,
        customer_id: options.invoiceCustomerId || customerId,
        grand_total: options.grandTotal || "100.0000",
        paid_total: options.paidTotal || "0.0000",
        status: options.invoiceStatus || "issued"
      };

  const payments = [];
  const legacyPaymentUnits = (options.legacyPayments || []).map(decimalToUnits);
  const returnUnits = decimalToUnits(options.completedReturns || "0.0000");

  const client = {
    invoice,
    payments,
    balanceQuery: null,

    async query(sql, values) {
      if (sql.startsWith("select id from customers")) {
        const customerExists =
          values[0] === customerId
          && (options.customerOrganizationId || organizationId) === values[1];

        return customerExists
          ? { rowCount: 1, rows: [{ id: customerId }] }
          : { rowCount: 0, rows: [] };
      }

      if (sql.startsWith("select * from customer_payments")) {
        const found = payments.find(payment =>
          payment.organization_id === values[0]
          && payment.idempotency_key === values[1]
        );

        return {
          rowCount: found ? 1 : 0,
          rows: found ? [found] : []
        };
      }

      if (sql.startsWith("select id,customer_id,grand_total,status from invoices")) {
        const invoiceMatches =
          invoice
          && invoice.id === values[0]
          && (options.invoiceOrganizationId || organizationId) === values[1]
          && invoice.customer_id === values[2];

        return invoiceMatches
          ? { rowCount: 1, rows: [invoice] }
          : { rowCount: 0, rows: [] };
      }

      if (sql.startsWith("select")) {
        if (sql.includes("as outstanding") && sql.includes("from invoices i")) {
          client.balanceQuery = sql;

          const oldPaymentUnits = legacyPaymentUnits.reduce((sum, amount) => sum + amount, 0n);
          const newPaymentUnits = payments
            .filter(payment =>
              payment.organization_id === values[0]
              && payment.invoice_id === values[1]
            )
            .reduce((sum, payment) => sum + decimalToUnits(payment.amount), 0n);

          const cachedPaidUnits = decimalToUnits(invoice.paid_total);
          const recordedPaidUnits = oldPaymentUnits + newPaymentUnits;
          const paidUnits = cachedPaidUnits > recordedPaidUnits
            ? cachedPaidUnits
            : recordedPaidUnits;
          const outstanding = decimalToUnits(invoice.grand_total) - paidUnits - returnUnits;

          return {
            rowCount: 1,
            rows: [{ outstanding: unitsToDecimal(outstanding) }]
          };
        }
      }

      if (sql.startsWith("insert into customer_payments")) {
        const payment = {
          id: "customer-payment-" + (payments.length + 1),
          organization_id: values[0],
          customer_id: values[1],
          invoice_id: values[2],
          amount: values[3],
          payment_date: values[4] || "2026-03-01",
          method: values[5],
          reference: values[6],
          idempotency_key: values[7],
          created_by: values[8]
        };

        payments.push(payment);
        return { rowCount: 1, rows: [payment] };
      }

      if (sql.startsWith("update invoices set paid_total=")) {
        const nextPaid = decimalToUnits(invoice.paid_total) + decimalToUnits(values[0]);
        invoice.paid_total = unitsToDecimal(nextPaid);

        if (invoice.status === "issued" && nextPaid > 0n) {
          invoice.status = nextPaid >= decimalToUnits(invoice.grand_total)
            ? "paid"
            : "partially_paid";
        }

        return { rowCount: 1, rows: [{ paid_total: invoice.paid_total }] };
      }

      throw new Error("Unexpected query: " + sql);
    }
  };

  return client;
}

function request(overrides = {}) {
  return {
    organization_id: organizationId,
    customer_id: customerId,
    invoice_id: invoiceId,
    amount: "30.0000",
    payment_date: "2026-03-01",
    method: "upi",
    reference: "UPI-REF-100",
    idempotency_key: "customer-payment-0001",
    created_by: "user-1",
    ...overrides
  };
}

test("records a partial invoice payment and advances the invoice paid total", async () => {
  const client = createClient({
    legacyPayments: ["20.0000"],
    paidTotal: "20.0000"
  });

  const result = await recordCustomerPayment(client, request());

  assert.equal(result.idempotent, false);
  assert.equal(result.payment.amount, "30.0000");
  assert.equal(client.invoice.paid_total, "50.0000");
  assert.equal(client.invoice.status, "partially_paid");
  assert.equal(client.payments.length, 1);

  assert.ok(client.balanceQuery.includes("p.organization_id = $1"));
  assert.ok(client.balanceQuery.includes("p.invoice_id = $2"));
  assert.ok(client.balanceQuery.includes("p.status = 'paid'"));
});

test("allows an unallocated customer advance larger than current invoices", async () => {
  const client = createClient({ noInvoice: true });

  const result = await recordCustomerPayment(client, request({
    invoice_id: null,
    amount: "1250.0000"
  }));

  assert.equal(result.payment.invoice_id, null);
  assert.equal(result.payment.amount, "1250.0000");
  assert.equal(client.payments.length, 1);
  assert.equal(client.invoice, null);
});

test("returns the original payment for an identical idempotent replay", async () => {
  const client = createClient();

  const first = await recordCustomerPayment(client, request());
  const replay = await recordCustomerPayment(client, request());

  assert.equal(replay.idempotent, true);
  assert.equal(replay.payment.id, first.payment.id);
  assert.equal(client.invoice.paid_total, "30.0000");
  assert.equal(client.payments.length, 1);
});

test("rejects an idempotency replay when the amount or date is different", async () => {
  const client = createClient();
  await recordCustomerPayment(client, request());

  await assert.rejects(
    recordCustomerPayment(client, request({ amount: "31.0000" })),
    { code: "IDEMPOTENCY_CONFLICT" }
  );

  await assert.rejects(
    recordCustomerPayment(client, request({ payment_date: "2026-03-02" })),
    { code: "IDEMPOTENCY_CONFLICT" }
  );

  assert.equal(client.invoice.paid_total, "30.0000");
  assert.equal(client.payments.length, 1);
});

test("rejects payment above the invoice outstanding amount", async () => {
  const client = createClient({
    legacyPayments: ["80.0000"],
    paidTotal: "80.0000"
  });

  await assert.rejects(
    recordCustomerPayment(client, request({ amount: "20.0001" })),
    { code: "OVERPAYMENT" }
  );

  assert.equal(client.payments.length, 0);
  assert.equal(client.invoice.paid_total, "80.0000");
});

test("rejects a customer belonging to another organization", async () => {
  const client = createClient({ customerOrganizationId: otherOrganizationId });

  await assert.rejects(
    recordCustomerPayment(client, request()),
    { code: "CUSTOMER_NOT_FOUND" }
  );

  assert.equal(client.payments.length, 0);
});

test("rejects an invoice belonging to another organization", async () => {
  const client = createClient({ invoiceOrganizationId: otherOrganizationId });

  await assert.rejects(
    recordCustomerPayment(client, request()),
    { code: "INVOICE_NOT_FOUND" }
  );

  assert.equal(client.payments.length, 0);
});

test("rejects an invoice belonging to a different customer", async () => {
  const client = createClient({ invoiceCustomerId: otherCustomerId });

  await assert.rejects(
    recordCustomerPayment(client, request()),
    { code: "INVOICE_NOT_FOUND" }
  );

  assert.equal(client.payments.length, 0);
});

test("rejects invoice-linked payments when the invoice is draft or cancelled", async () => {
  for (const invoiceStatus of ["draft", "cancelled"]) {
    const client = createClient({ invoiceStatus });

    await assert.rejects(
      recordCustomerPayment(client, request()),
      { code: "INVOICE_NOT_FOUND" }
    );

    assert.equal(client.payments.length, 0);
  }
});

test("matches equivalent Date and ISO payment dates for idempotency", () => {
  const payment = {
    ...request(),
    payment_date: new Date(2026, 2, 1)
  };

  assert.equal(sameCustomerPaymentRequest(payment, request()), true);
  assert.equal(
    sameCustomerPaymentRequest(payment, request({ payment_date: "2026-03-02" })),
    false
  );
});
