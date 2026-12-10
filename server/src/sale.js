// Shared invoice/sale transaction. This body is the original /api/sales
// transaction moved verbatim so Retail keeps its established calculations and writes.
export async function executeSaleTransaction(client, req, d, { storeFor, nextNumber, audit, sbSafe }) {
      if(d.idempotency_key){
        const existing=await client.query("select * from invoices where organization_id=$1 and idempotency_key=$2",[req.user.orgId,d.idempotency_key]);
        if(existing.rowCount)return {invoice:existing.rows[0],idempotent:true};
      }
      const storeId=await storeFor(client,req.user.orgId,d.store_id);
      const org=(await client.query("select * from organizations where id=$1",[req.user.orgId])).rows[0];
      let customer=null;
      if(d.customer_id){
        const c=await client.query("select * from customers where id=$1 and organization_id=$2",[d.customer_id,req.user.orgId]);
        if(!c.rowCount)throw Object.assign(new Error("Customer not found"),{code:"CUSTOMER_NOT_FOUND"});
        customer=c.rows[0];
      }
      let subtotal=0,discount=0,taxTotal=0;
      const taxSettings=(await client.query("select tax_mode from business_settings where organization_id=$1",[req.user.orgId])).rows[0];
      const businessTaxMode=String(taxSettings?.tax_mode||"exclusive");
      const inclusiveTax=businessTaxMode==="inclusive";
      const lines=[];
      for(const item of d.items){
        const pr=await client.query("select p.*,coalesce(tp.rate,0) tax_rate,coalesce(tp.components,'[]'::jsonb) tax_components from products p left join tax_profiles tp on tp.id=p.tax_profile_id where p.id=$1 and p.organization_id=$2 and p.is_active=true",[item.product_id,req.user.orgId]);
        if(!pr.rowCount)throw Object.assign(new Error("Product not found"),{code:"PRODUCT_NOT_FOUND"});
        const product=pr.rows[0];
        const sb=await client.query("select quantity from stock_balances where organization_id=$1 and store_id=$2 and product_id=$3 for update",[req.user.orgId,storeId,product.id]);
        const stock=sb.rowCount?Number(sb.rows[0].quantity):0;
        if(product.stock_tracking && stock < Number(item.quantity)){
          const settings=(await client.query("select negative_stock_allowed from business_settings where organization_id=$1",[req.user.orgId])).rows[0];
          if(!settings || !settings.negative_stock_allowed)throw Object.assign(new Error("Insufficient stock"),{code:"INSUFFICIENT_STOCK",product:product.name,available:stock,requested:Number(item.quantity)});
        }
        const unitPrice=item.unit_price === undefined ? Number(product.selling_price) : Number(item.unit_price);
        const lineGross=unitPrice*Number(item.quantity);
        const lineDiscount=Math.min(Number(item.discount_amount),lineGross);
        const taxable=Math.max(0,lineGross-lineDiscount);
        const configuredTaxRate=Number(product.tax_rate||0);
        const effectiveTaxRate=org.gst_enabled?(configuredTaxRate>0?configuredTaxRate:5):0;
        subtotal+=lineGross; discount+=lineDiscount;
        lines.push({product:product,quantity:Number(item.quantity),unitPrice:unitPrice,discount:lineDiscount,baseTaxable:taxable,taxable:taxable,taxRate:effectiveTaxRate,inclusiveTax:inclusiveTax,tax:0,total:taxable,stock:stock});
      }
      const discountableTotal=lines.reduce(function(sum,line){return sum+line.baseTaxable;},0);
      const globalDiscount=Math.min(Number(d.discount_total),discountableTotal);
      discount+=globalDiscount;
      for(const line of lines){
        const allocatedDiscount=discountableTotal>0?globalDiscount*(line.baseTaxable/discountableTotal):0;
        line.discount+=allocatedDiscount;
        const lineAmount=Math.max(0,line.baseTaxable-allocatedDiscount);
        line.tax=line.inclusiveTax?(line.taxRate>0?lineAmount*line.taxRate/(100+line.taxRate):0):lineAmount*line.taxRate/100;
        line.taxable=line.inclusiveTax?Math.max(0,lineAmount-line.tax):lineAmount;
        line.total=line.inclusiveTax?lineAmount:line.taxable+line.tax;
        taxTotal+=line.tax;
        delete line.baseTaxable;
      }
      const grand=Math.max(0,inclusiveTax?subtotal-discount:subtotal-discount+taxTotal);
      const paid=Math.min(Number(d.payment_amount === undefined ? grand : d.payment_amount),grand);
      const status=paid>=grand ? "paid" : paid>0 ? "partially_paid" : "issued";
      const invoiceNumber=await nextNumber(client,req.user.orgId,storeId,null,"invoice");
      const invoice=(await client.query(
        "insert into invoices(organization_id,store_id,customer_id,invoice_number,status,invoice_type,currency_code,subtotal,discount_total,taxable_total,tax_total,grand_total,paid_total,tax_snapshot,buyer_snapshot,seller_snapshot,created_by,idempotency_key) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning *",
        [req.user.orgId,storeId,customer ? customer.id:null,invoiceNumber,status,org.gst_enabled?"tax_invoice":"invoice",d.currency_code,subtotal,discount,Math.max(0,subtotal-discount),taxTotal,grand,paid,JSON.stringify({country:org.country_code,gst_enabled:Boolean(org.gst_enabled),tax_mode:businessTaxMode,tax_registration_number:org.tax_registration_number||null}),JSON.stringify(customer || {}),JSON.stringify({name:org.name,country_code:org.country_code,currency_code:org.currency_code,gst_enabled:Boolean(org.gst_enabled),tax_registration_number:org.tax_registration_number||null}),req.user.sub,d.idempotency_key || null]
      )).rows[0];
      for(const line of lines){
        const ii=(await client.query("insert into invoice_items(invoice_id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id",[invoice.id,line.product.id,line.product.name,line.quantity,line.unitPrice,line.discount,line.taxable,line.taxRate,line.tax,line.total])).rows[0];
        if(line.product.stock_tracking){
          if(sbSafe(line.stock - line.quantity)){}
          await client.query("insert into stock_balances(organization_id,store_id,product_id,quantity) values($1,$2,$3,$4) on conflict(organization_id,store_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now()",[req.user.orgId,storeId,line.product.id,-line.quantity]);
          await client.query("insert into stock_movements(organization_id,store_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by,idempotency_key) values($1,$2,$3,'sale',$4,$5,'invoice',$6,$7,$8)",[req.user.orgId,storeId,line.product.id,-line.quantity,line.product.purchase_price,invoice.id,req.user.sub,d.idempotency_key ? d.idempotency_key+"-"+line.product.id : null]);
        }
      }
      if(paid>0) await client.query("insert into payments(organization_id,invoice_id,method,amount,currency_code,status,reference,created_by) values($1,$2,$3,$4,$5,'paid',$6,$7)",[req.user.orgId,invoice.id,d.payment_method,paid,d.currency_code,d.payment_reference || null,req.user.sub]);
      await audit(client,req,"create","invoice",invoice.id,null,invoice);
      return {invoice:invoice,idempotent:false};
}
