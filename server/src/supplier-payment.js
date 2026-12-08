import { decimalToUnits, normalizeLedgerDate, unitsToDecimal } from "./ledger.js";

function samePaymentDate(paymentDate, requestDate) {
  if (!requestDate) return true;
  const existingDate = normalizeLedgerDate(paymentDate);
  const requestedDate = normalizeLedgerDate(requestDate);
  return existingDate !== null && existingDate === requestedDate;
}

export function samePaymentRequest(payment, request) {
  return String(payment.supplier_id) === String(request.supplier_id)
    && String(payment.purchase_id || "") === String(request.purchase_id || "")
    && decimalToUnits(payment.amount) === decimalToUnits(request.amount)
    && payment.method === request.method
    && (payment.reference || null) === (request.reference || null)
    && samePaymentDate(payment.payment_date, request.payment_date);
}

function codedError(code, message, details) {
  return Object.assign(new Error(message), { code, details });
}

export async function recordSupplierPayment(client, request) {
  const supplier = await client.query(
    "select id from suppliers where id=$1 and organization_id=$2 for update",
    [request.supplier_id, request.organization_id]
  );
  if (!supplier.rowCount) {
    throw codedError("SUPPLIER_NOT_FOUND", "Supplier not found.");
  }

  const existing = await client.query(
    "select * from supplier_payments where organization_id=$1 and idempotency_key=$2",
    [request.organization_id, request.idempotency_key]
  );
  if (existing.rowCount) {
    if (!samePaymentRequest(existing.rows[0], request)) {
      throw codedError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for a different payment.");
    }
    return { payment: existing.rows[0], idempotent: true };
  }

  let purchase = null;
  if (request.purchase_id) {
    const result = await client.query(
      "select id,total,paid_total from suppliers_purchases where id=$1 and organization_id=$2 and supplier_id=$3 for update",
      [request.purchase_id, request.organization_id, request.supplier_id]
    );
    if (!result.rowCount) {
      throw codedError("PURCHASE_NOT_FOUND", "Purchase not found for this supplier.");
    }
    purchase = result.rows[0];
    const purchaseRemaining = decimalToUnits(purchase.total) - decimalToUnits(purchase.paid_total);
    if (decimalToUnits(request.amount) > purchaseRemaining) {
      throw codedError("OVERPAYMENT", "Payment exceeds the purchase balance.", {
        remaining: unitsToDecimal(purchaseRemaining > 0n ? purchaseRemaining : 0n)
      });
    }
  }

  const balance = await client.query(
    "select s.opening_balance"
      + "+coalesce((select sum(p.total-p.paid_total) from suppliers_purchases p where p.organization_id=$1 and p.supplier_id=$2),0)"
      + "-coalesce((select sum(sp.amount) from supplier_payments sp where sp.organization_id=$1 and sp.supplier_id=$2 and sp.purchase_id is null),0) outstanding"
      + " from suppliers s where s.id=$2 and s.organization_id=$1",
    [request.organization_id, request.supplier_id]
  );
  const remaining = decimalToUnits(balance.rows[0].outstanding);
  if (decimalToUnits(request.amount) > remaining) {
    throw codedError("OVERPAYMENT", "Payment exceeds the supplier balance.", {
      remaining: unitsToDecimal(remaining > 0n ? remaining : 0n)
    });
  }

  const inserted = await client.query(
    "insert into supplier_payments(organization_id,supplier_id,purchase_id,amount,payment_date,method,reference,idempotency_key,created_by)"
      + " values($1,$2,$3,$4,coalesce($5::date,current_date),$6,$7,$8,$9) returning *",
    [
      request.organization_id,
      request.supplier_id,
      request.purchase_id || null,
      request.amount,
      request.payment_date || null,
      request.method,
      request.reference || null,
      request.idempotency_key,
      request.created_by
    ]
  );
  const payment = inserted.rows[0];

  if (purchase) {
    const updated = await client.query(
      "update suppliers_purchases set paid_total=paid_total+$1::numeric where id=$2 and organization_id=$3 and supplier_id=$4 and paid_total+$1::numeric<=total returning paid_total",
      [request.amount, purchase.id, request.organization_id, request.supplier_id]
    );
    if (!updated.rowCount) {
      throw codedError("OVERPAYMENT", "Payment exceeds the purchase balance.", {
        remaining: unitsToDecimal(decimalToUnits(purchase.total) - decimalToUnits(purchase.paid_total))
      });
    }
  }

  return { payment, idempotent: false };
}
