import { decimalToUnits, normalizeLedgerDate, unitsToDecimal } from "./ledger.js";
const ISSUED_STATUSES=new Set(["issued","partially_paid","paid","refunded"]);
function sameDate(existing,requested){if(!requested)return true;const a=normalizeLedgerDate(existing),b=normalizeLedgerDate(requested);return a!==null&&a===b;}
export function sameCustomerPaymentRequest(payment,request){
 return String(payment.customer_id)===String(request.customer_id)
  &&String(payment.invoice_id||"")===String(request.invoice_id||"")
  &&decimalToUnits(payment.amount)===decimalToUnits(request.amount)
  &&payment.method===request.method&&(payment.reference||null)===(request.reference||null)
  &&sameDate(payment.payment_date,request.payment_date);
}
function codedError(code,message,details){return Object.assign(new Error(message),{code,details});}
export async function recordCustomerPayment(client,request){
 const customer=await client.query("select id from customers where id=$1 and organization_id=$2 for update",[request.customer_id,request.organization_id]);
 if(!customer.rowCount)throw codedError("CUSTOMER_NOT_FOUND","Customer not found.");
 const previous=await client.query("select * from customer_payments where organization_id=$1 and idempotency_key=$2",[request.organization_id,request.idempotency_key]);
 if(previous.rowCount){if(!sameCustomerPaymentRequest(previous.rows[0],request))throw codedError("IDEMPOTENCY_CONFLICT","Idempotency key was already used for a different payment.");return {payment:previous.rows[0],idempotent:true};}
 let invoice=null;
 if(request.invoice_id){
  const found=await client.query("select id,customer_id,grand_total,status from invoices where id=$1 and organization_id=$2 and customer_id=$3 for update",[request.invoice_id,request.organization_id,request.customer_id]);
  if(!found.rowCount||!ISSUED_STATUSES.has(found.rows[0].status))throw codedError("INVOICE_NOT_FOUND","Issued invoice not found for this customer.");
  invoice=found.rows[0];
  const balance=await client.query(
   "select i.grand_total-greatest(i.paid_total,"
    +"coalesce((select sum(p.amount) from payments p where p.organization_id=$1 and p.invoice_id=$2 and p.status='paid'),0)"
    "+coalesce((select sum(cp.amount) from customer_payments cp where cp.organization_id=$1 and cp.invoice_id=$2),0))"
    "-coalesce((select sum(r.total) from returns r where r.organization_id=$1 and r.invoice_id=$2 and r.status='completed'),0) outstanding "
    +"from invoices i where i.id=$2 and i.organization_id=$1 and i.customer_id=$3",
   [request.organization_id,request.invoice_id,request.customer_id]);
  const remaining=decimalToUnits(balance.rows[0].outstanding);
  if(decimalToUnits(request.amount)>(remaining>0n?remaining:0n))throw codedError("OVERPAYMENT","Payment exceeds the invoice outstanding amount.",{remaining:unitsToDecimal(remaining>0n?remaining:0n)});
 }
 const inserted=await client.query(
  "insert into customer_payments(organization_id,customer_id,invoice_id,amount,payment_date,method,reference,idempotency_key,created_by) values($1,$2,$3,$4,coalesce($5::date,current_date),$6,$7,$8,$9) returning *",
  [request.organization_id,request.customer_id,request.invoice_id||null,request.amount,request.payment_date||null,request.method,request.reference||null,request.idempotency_key,request.created_by]);
 const payment=inserted.rows[0];
 if(invoice)await client.query(
  "update invoices set paid_total=paid_total+$1::numeric,status=case when status in ('issued','partially_paid') and paid_total+$1::numeric>=grand_total then 'paid' when status='issued' and paid_total+$1::numeric>0 then 'partially_paid' else status end,updated_at=now() where id=$2 and organization_id=$3 and customer_id=$4",
  [request.amount,invoice.id,request.organization_id,request.customer_id]);
 return {payment,idempotent:false};
}
