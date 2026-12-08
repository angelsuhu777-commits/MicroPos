import test from "node:test";
import assert from "node:assert/strict";
import {decimalToUnits,unitsToDecimal} from "../src/ledger.js";
import {recordCustomerPayment,sameCustomerPaymentRequest} from "../src/customer-payment.js";
const cid="11111111-1111-4111-8111-111111111111",iid="22222222-2222-4222-8222-222222222222",org="33333333-3333-4333-8333-333333333333",foreign="44444444-4444-4444-8444-444444444444";
function client(o={}){
 const invoice=o.noInvoice?null:{id:iid,customer_id:o.invoiceCustomer||cid,grand_total:"100.0000",paid_total:o.paidTotal||"0.0000",status:o.status||"issued"};
 const payments=[],legacy=(o.legacy||[]).map(decimalToUnits);
 return {invoice,payments,async query(sql,v){
  if(sql.startsWith("select id from customers"))return o.customerOrg===foreign?{rowCount:0,rows:[]}:{rowCount:1,rows:[{id:cid}]};
  if(sql.startsWith("select * from customer_payments")){const x=payments.find(p=>p.organization_id===v[0]&&p.idempotency_key===v[1]);return {rowCount:x?1:0,rows:x?[x]:[]};}
  if(sql.startsWith("select id,customer_id,grand_total,status from invoices")){const ok=invoice&&o.invoiceOrg!==foreign&&invoice.customer_id===v[2];return ok?{rowCount:1,rows:[invoice]}:{rowCount:0,rows:[]};}
  if(sql.startsWith("select i.grand_total")){const old=legacy.reduce((a,b)=>a+b,0n),newer=payments.filter(p=>p.invoice_id===v[1]).reduce((a,p)=>a+decimalToUnits(p.amount),0n),cached=decimalToUnits(invoice.paid_total),paid=cached>old+newer?cached:old+newer;return {rowCount:1,rows:[{outstanding:unitsToDecimal(decimalToUnits(invoice.grand_total)-paid)}]};}
  if(sql.startsWith("insert into customer_payments")){const p={id:"cp-"+(payments.length+1),organization_id:v[0],customer_id:v[1],invoice_id:v[2],amount:v[3],payment_date:v[4]||"2026-03-01",method:v[5],reference:v[6],idempotency_key:v[7],created_by:v[8]};payments.push(p);return {rowCount:1,rows:[p]};}
  if(sql.startsWith("update invoices set paid_total=")){invoice.paid_total=unitsToDecimal(decimalToUnits(invoice.paid_total)+decimalToUnits(v[0]));return {rowCount:1,rows:[invoice]};}
  throw Error("Unexpected SQL: "+sql);
 }};
}
function request(overrides={}){return {organization_id:org,customer_id:cid,invoice_id:iid,amount:"30.0000",payment_date:"2026-03-01",method:"upi",reference:"UPI-REF",idempotency_key:"customer-payment-0001",created_by:"user",...overrides};}
test("partial customer invoice payment updates paid_total",async()=>{const c=client({legacy:["20.0000"]}),r=await recordCustomerPayment(c,request());assert.equal(r.payment.amount,"30.0000");assert.equal(c.invoice.paid_total,"30.0000");assert.equal(c.payments.length,1);});
test("unallocated customer advance is accepted",async()=>{const c=client({noInvoice:true}),r=await recordCustomerPayment(c,request({invoice_id:null,amount:"1250.0000"}));assert.equal(r.payment.invoice_id,null);assert.equal(c.payments.length,1);});
test("idempotent replay does not double post",async()=>{const c=client(),a=await recordCustomerPayment(c,request()),b=await recordCustomerPayment(c,request());assert.equal(b.idempotent,true);assert.equal(b.payment.id,a.payment.id);assert.equal(c.payments.length,1);assert.equal(c.invoice.paid_total,"30.0000");});
test("invoice overpayment is rejected",async()=>{const c=client({legacy:["80.0000"]});await assert.rejects(recordCustomerPayment(c,request({amount:"20.0001"})),{code:"OVERPAYMENT"});assert.equal(c.payments.length,0);});
test("cross-organization customer or invoice is rejected",async()=>{await assert.rejects(recordCustomerPayment(client({customerOrg:foreign}),request()),{code:"CUSTOMER_NOT_FOUND"});await assert.rejects(recordCustomerPayment(client({invoiceOrg:foreign}),request()),{code:"INVOICE_NOT_FOUND"});});
test("draft and cancelled invoices cannot receive payments",async()=>{for(const status of ["draft","cancelled"])await assert.rejects(recordCustomerPayment(client({status}),request()),{code:"INVOICE_NOT_FOUND"});});
test("idempotency checks date",()=>{assert.equal(sameCustomerPaymentRequest(request(),request()),true);assert.equal(sameCustomerPaymentRequest(request({payment_date:"2026-03-02"}),request()),false);});
