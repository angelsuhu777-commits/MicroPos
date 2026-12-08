import { decimalToUnits, normalizeLedgerDate, unitsToDecimal } from "./ledger.js";

const FINANCIALLY_ISSUED_STATUSES = new Set([
  "issued",
  "partially_paid",
  "paid",
  "refunded"
]);

function samePaymentDate(paymentDate, requestDate) {
  if (!requestDate) return true;

  const existingDate = normalizeLedgerDate(paymentDate);
  const requestedDate = normalizeLedgerDate(requestDate);

  return existingDate !== null && existingDate === requestedDate;
}

export function sameCustomerPaymentRequest(payment, request) {
  return String(payment.customer_id) === String(request.customer_id)
    && String(payment.invoice_id || "") === String(request.invoice_id || "")
    && decimalToUnits(payment.amount) === decimalToUnits(request.amount)
    && payment.method === request.method
    && (payment.reference || null) === (request.reference || null)
    && samePaymentDate(payment.payment_date, request.payment_date);
}

function codedError(code, message, details) {
  return Object.assign(new Error(message), { code, details });
}

/**
 * Records a customer payment using the caller's transaction client.
 *
 * The caller must wrap this function in runTx(). The customer row lock
 * serializes payments (including advances) for the same customer; an
 * invoice-linked payment additionally locks that invoice before checking
 * its remaining balance.
 */
export async function recordCustomerPayment(client, request) {
  const customer = await client.query(
    "select id from customers where id=$1 and organization_id=$2 for update",
    [request.customer_id, request.organization_id]
  );

  if (!customer.rowCount) {
    throw codedError("CUSTOMER_NOT_FOUND", "Customer not found.");
  }

  const existing = await client.query(
    "select * from customer_payments where organization_id=$1 and idempotency_key=$2",
    [request.organization_id, request.idempotency_key]
  );

  if (existing.rowCount) {
    if (!sameCustomerPaymentRequest(existing.rows[0], request)) {
      throw codedError(
        "IDEMPOTENCY_CONFLICT",
        "Idempotency key was already used for a different payment."
      );
    }

    return { payment: existing.rows[0], idempotent: true };
  }

  let invoice = null;

  if (request.invoice_id) {
    const result = await client.query(
      "select id,customer_id,grand_total,status from invoices "
        + "where id=$1 and organization_id=$2 and customer_id=$3 for update",
      [request.invoice_id, request.organization_id, request.customer_id]
    );

    if (!result.rowCount || !FINANCIALLY_ISSUED_STATUSES.has(result.rows[0].status)) {
      throw codedError("INVOICE_NOT_FOUND", "Issued invoice not found for this customer.");
    }

    invoice = result.rows[0];

    // paid_total is the invoice's persisted aggregate. The payments and
    // customer_payments sums are included as a compatibility fallback for
    // rows where that aggregate does not yet reflect all payment records.
    // greatest() prevents adding the same legacy payments twice.
    const balance = await client.query(
      `select
         i.grand_total
         - greatest(
             i.paid_total,
             coalesce((
               select sum(p.amount)
               from payments p
               where p.organization_id = $1
                 and p.invoice_id = $2
                 and p.status = 'paid'
             ), 0)
             + coalesce((
               select sum(cp.amount)
               from customer_payments cp
               where cp.organization_id = $1
                 and cp.invoice_id = $2
             ), 0)
           )
         - coalesce((
             select sum(r.total)
             from returns r
             where r.organization_id = $1
               and r.invoice_id = $2
               and r.status = 'completed'
           ), 0) as outstanding
       from invoices i
       where i.id = $2
         and i.organization_id = $1
         and i.customer_id = $3`,
      [request.organization_id, request.invoice_id, request.customer_id]
    );

    const remaining = decimalToUnits(balance.rows[0].outstanding);
    const available = remaining > 0n ? remaining : 0n;

    if (decimalToUnits(request.amount) > available) {
      throw codedError(
        "OVERPAYMENT",
        "Payment exceeds the invoice outstanding amount.",
        { remaining: unitsToDecimal(available) }
      );
    }
  }

  const inserted = await client.query(
    "insert into customer_payments(organization_id,customer_id,invoice_id,amount,payment_date,method,reference,idempotency_key,created_by)"
      + " values($1,$2,$3,$4,coalesce($5::date,current_date),$6,$7,$8,$9) returning *",
    [
      request.organization_id,
      request.customer_id,
      request.invoice_id || null,
      request.amount,
      request.payment_date || null,
      request.method,
      request.reference || null,
      request.idempotency_key,
      request.created_by
    ]
  );

  const payment = inserted.rows[0];

  if (invoice) {
    await client.query(
      "update invoices set paid_total=paid_total+$1::numeric,"
        + "status=case when status in ('issued','partially_paid') and paid_total+$1::numeric>=grand_total then 'paid' "
        + "when status='issued' and paid_total+$1::numeric>0 then 'partially_paid' else status end,"
        + "updated_at=now() where id=$2 and organization_id=$3 and customer_id=$4",
      [request.amount, invoice.id, request.organization_id, request.customer_id]
    );
  }

  return { payment, idempotent: false };
}
