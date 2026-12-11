import express from "express";
import { z } from "zod";
import { decimalToUnits, unitsToDecimal } from "./ledger.js";

const uuid = z.string().uuid();
const positive = z.coerce.number().finite().positive();
const tableCreateSchema = z.object({
  store_id: uuid.optional(),
  table_number: z.string().trim().min(1).max(40),
  capacity: z.coerce.number().int().min(1).max(100).default(2),
  area: z.string().trim().min(1).max(80).default("Main"),
  sort_order: z.coerce.number().int().default(0)
});
const tableUpdateSchema = z.object({
  table_number: z.string().trim().min(1).max(40).optional(),
  capacity: z.coerce.number().int().min(1).max(100).optional(),
  area: z.string().trim().min(1).max(80).optional(),
  sort_order: z.coerce.number().int().optional()
}).refine((value) => Object.keys(value).length > 0);
const tableMoveSchema = z.object({
  target_table_id: uuid,
  order_version: z.coerce.number().int().positive(),
  source_table_version: z.coerce.number().int().positive(),
  target_table_version: z.coerce.number().int().positive(),
  idempotency_key: z.string().trim().min(8).max(200)
});
const tableMergeSchema = z.object({
  target_order_id: uuid,
  source_order_version: z.coerce.number().int().positive(),
  target_order_version: z.coerce.number().int().positive(),
  source_table_version: z.coerce.number().int().positive(),
  target_table_version: z.coerce.number().int().positive(),
  idempotency_key: z.string().trim().min(8).max(200)
});
const openOrderSchema = z.object({
  customer_id: uuid.nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200).optional()
});
const serviceOrderSchema = z.object({
  order_type: z.enum(["takeaway","delivery"]),
  customer_name: z.string().trim().min(1).max(120),
  customer_phone: z.string().trim().min(1).max(40),
  delivery_address: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200)
}).refine(body => body.order_type !== "delivery" || Boolean(body.delivery_address?.trim()), {
  message: "Delivery address is required.", path: ["delivery_address"]
});
const reportDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Use a valid calendar date.");
const reservationCreateSchema = z.object({
  table_id: uuid.nullable().optional(),
  customer_name: z.string().trim().min(1).max(120),
  customer_phone: z.string().trim().min(1).max(40),
  reservation_date: reportDate,
  starts_at: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  ends_at: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  party_size: z.coerce.number().int().min(1).max(100),
  notes: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200)
}).refine(body => body.ends_at > body.starts_at, {
  message: "End time must be later than start time.", path: ["ends_at"]
});
const reservationFiltersSchema = z.object({
  reservation_date: reportDate.optional(),
  status: z.enum(["confirmed","seated","completed","cancelled","no_show"]).optional()
});
const reservationStatusSchema = z.object({
  status: z.enum(["seated","completed","cancelled","no_show"]),
  version: z.coerce.number().int().positive()
});
const rawMaterialCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  unit_code: z.enum(["g","kg","ml","l","pcs"]),
  low_stock_threshold: z.coerce.number().finite().nonnegative().max(999999999999999),
  idempotency_key: z.string().trim().min(8).max(200)
});
const rawMaterialStockInSchema = z.object({
  quantity: z.coerce.number().finite().positive().max(999999999999999),
  reason: z.string().trim().min(1).max(300),
  idempotency_key: z.string().trim().min(8).max(200)
});
const productRecipeSchema = z.object({
  version: z.coerce.number().int().min(0),
  idempotency_key: z.string().trim().min(8).max(200),
  items: z.array(z.object({
    raw_material_id: uuid,
    quantity_per_product: z.coerce.number().finite().positive().max(999999999999999)
  })).max(100)
}).refine(body => new Set(body.items.map(item => item.raw_material_id)).size === body.items.length, {
  message: "A raw material can appear only once in a recipe.", path: ["items"]
});

const restaurantOrderFiltersSchema = z.object({
  status: z.enum(["open","billed","closed","cancelled"]).optional(),
  order_type: z.enum(["dine_in","takeaway","delivery"]).optional(),
  from_date: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).optional(),
  to_date: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/).optional(),
  search: z.string().trim().max(100).optional()
});
const restaurantReportFiltersSchema = z.object({
  from_date: reportDate,
  to_date: reportDate,
  order_type: z.enum(["dine_in","takeaway","delivery"]).optional()
});
const addItemSchema = z.object({
  product_id: uuid,
  quantity: positive,
  variant_id: uuid.nullable().optional(),
  addon_ids: z.array(uuid).max(100).optional().default([]),
  note: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200).optional()
});
const menuOptionSetSchema = z.object({
  version: z.coerce.number().int().min(0),
  idempotency_key: z.string().trim().min(8).max(200),
  variants: z.array(z.object({
    id: uuid.optional(),
    name: z.string().trim().min(1).max(80),
    price: z.coerce.number().finite().nonnegative().max(999999999999999),
    sort_order: z.coerce.number().int().default(0)
  })).max(50),
  addon_groups: z.array(z.object({
    id: uuid.optional(),
    name: z.string().trim().min(1).max(80),
    min_selections: z.coerce.number().int().min(0).max(50).default(0),
    max_selections: z.coerce.number().int().min(0).max(50).default(0),
    sort_order: z.coerce.number().int().default(0),
    addons: z.array(z.object({
      id: uuid.optional(),
      name: z.string().trim().min(1).max(80),
      price: z.coerce.number().finite().nonnegative().max(999999999999999),
      sort_order: z.coerce.number().int().default(0)
    })).max(50)
  }).refine(group =>
    group.min_selections <= group.max_selections &&
    group.max_selections <= group.addons.length
  )).max(20)
});
const updateItemSchema = z.object({
  quantity: positive.optional(),
  note: z.string().trim().max(500).nullable().optional()
}).refine((value) => Object.keys(value).length > 0);
const sendKotSchema = z.object({
  idempotency_key: z.string().trim().min(8).max(200)
});
const cancelItemSchema = z.object({
  quantity: positive.optional(),
  reason: z.string().trim().min(1).max(500),
  idempotency_key: z.string().trim().min(8).max(200)
});
const billOrderSchema = z.object({
  version: z.coerce.number().int().positive(),
  discount_type: z.enum(["fixed", "percent"]).default("fixed"),
  discount_value: z.coerce.number().finite().nonnegative().max(999999999999999).default(0),
  discount_reason: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200)
}).refine(body => body.discount_type !== "percent" || body.discount_value <= 100, {
  message: "Percentage discount cannot exceed 100%.", path: ["discount_value"]
});
const kotStatusSchema = z.object({
  status: z.enum(["preparing", "ready", "served"])
});
const orderPaymentSchema = z.object({
  version: z.coerce.number().int().positive(),
  amount: z.union([
    z.string().regex(/^\d{1,15}(?:\.\d{1,4})?$/).refine((value) => /[1-9]/.test(value)),
    z.number().finite().positive().refine((value) => Number.isSafeInteger(value * 10000))
  ]),
  method: z.enum(["cash","upi","card","bank","other"]),
  reference: z.string().max(200).optional().nullable(),
  idempotency_key: z.string().trim().min(8).max(200)
}).transform((body) => ({
  ...body,
  amount: typeof body.amount === "number" ? body.amount.toFixed(4) : body.amount.trim()
}));

function operationError(code, message, details) {
  return Object.assign(new Error(message), { code, details });
}

export function unsentQuantity(item) {
  return Math.max(0, Number(item.quantity || 0) - Number(item.sent_quantity || 0));
}

export function validateEditableQuantity(item, quantity) {
  const minimum = Number(item.sent_quantity || 0);
  if (!Number.isFinite(Number(quantity)) || Number(quantity) < minimum || Number(quantity) <= 0) {
    throw operationError("SENT_ITEM_QUANTITY_LOCKED",
      "Quantity cannot be lower than the quantity already sent.",
      { minimum_quantity: minimum });
  }
  return Number(quantity);
}

export function assertItemRemovable(item) {
  if (Number(item.sent_quantity || 0) > 0 || Number(item.cancelled_quantity || 0) > 0) {
    throw operationError("SENT_ITEM_CANNOT_BE_REMOVED",
      "A sent item cannot be removed. Cancel the sent quantity with a reason.");
  }
}

export function nextKotNumber(kots) {
  return Math.max(0, ...(kots || []).map((kot) => Number(kot.kot_number || 0))) + 1;
}

export function buildKotSnapshot({ kotNumber, kotType = "items", order, table, items, reason = null }) {
  return {
    kot_number: String(kotNumber).padStart(3, "0"),
    kot_type: kotType,
    order_id: order.id,
    order_type: order.order_type || "dine_in",
    token_number: order.token_number || null,
    customer_name: order.customer_name || null,
    customer_phone: order.customer_phone || null,
    table_number: table.table_number,
    table_area: table.area || "Main",
    created_at: new Date().toISOString(),
    cancellation_reason: reason,
    items: items.map((item) => ({
      order_item_id: item.id,
      product_id: item.product_id,
      name: item.product_name_snapshot,
      variant: item.variant_snapshot || null,
      addons: Array.isArray(item.addons_snapshot) ? item.addons_snapshot : [],
      unit_price: Number(item.unit_price_snapshot || 0),
      quantity: Number(item.quantity),
      note: item.note || null
    }))
  };
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  }
  return value;
}

function stableJson(value) {
  return JSON.stringify(stableValue(value));
}

export function resolveMenuSelection({
  product, variants = [], addonGroups = [], addons = [], variantId = null, addonIds = []
}) {
  const selectedIds = Array.isArray(addonIds) ? addonIds : [];
  if (new Set(selectedIds).size !== selectedIds.length) {
    throw operationError("ADDON_SELECTION_INVALID", "An add-on cannot be selected more than once.");
  }
  let variant = null;
  if (variants.length) {
    variant = variants.find(entry => entry.id === variantId) || null;
    if (!variant) throw operationError("VARIANT_REQUIRED", "Choose an available product variant.");
  } else if (variantId) {
    throw operationError("VARIANT_NOT_FOUND", "The selected product variant is no longer available.");
  }
  if (selectedIds.length !== addons.length) {
    throw operationError("ADDON_SELECTION_INVALID", "One or more selected add-ons are unavailable for this product.");
  }
  for (const group of addonGroups) {
    const count = addons.filter(entry => entry.addon_group_id === group.id).length;
    if (count < Number(group.min_selections) || count > Number(group.max_selections)) {
      throw operationError("ADDON_SELECTION_INVALID",
        "Select between " + group.min_selections + " and " + group.max_selections + " add-ons for " + group.name + ".",
        { group_id: group.id, minimum: Number(group.min_selections), maximum: Number(group.max_selections), selected: count });
    }
  }
  if (addons.some(entry => !addonGroups.some(group => group.id === entry.addon_group_id))) {
    throw operationError("ADDON_SELECTION_INVALID", "An add-on belongs to an unavailable selection group.");
  }
  const totalUnits = decimalToUnits(variant ? variant.price : product.selling_price) +
    addons.reduce((sum, addon) => sum + decimalToUnits(addon.price), 0n);
  return {
    variantId: variant ? variant.id : null,
    variantSnapshot: variant ? {
      id: variant.id,
      name: variant.name,
      price: unitsToDecimal(decimalToUnits(variant.price))
    } : null,
    addonsSnapshot: addons.map(addon => ({
      id: addon.id,
      addon_group_id: addon.addon_group_id,
      group_name: addon.group_name,
      name: addon.name,
      price: unitsToDecimal(decimalToUnits(addon.price))
    })),
    unitPrice: unitsToDecimal(totalUnits)
  };
}

function orderItemDescription(item) {
  const parts = [item.product_name_snapshot];
  if (item.variant_snapshot && item.variant_snapshot.name) parts.push(item.variant_snapshot.name);
  const addons = Array.isArray(item.addons_snapshot) ? item.addons_snapshot : [];
  if (addons.length) {
    parts.push("Add-ons: " + addons.map(addon =>
      addon.group_name ? addon.group_name + " · " + addon.name : addon.name
    ).join(", "));
  }
  return parts.join(" — ");
}

async function loadMenuOptionSet(queryable, orgId, productId) {
  const optionSet = await queryable.query(
    `select id,version from restaurant_product_option_sets where organization_id=$1 and product_id=$2`,
    [orgId, productId]
  );
  if (!optionSet.rowCount) return { product_id: productId, version: 0, variants: [], addon_groups: [] };
  const [variants, groups, addons] = await Promise.all([
    queryable.query(
      `select id,name,price,sort_order from restaurant_product_variants
        where organization_id=$1 and product_id=$2 and is_active=true
        order by sort_order,name`,
      [orgId, productId]
    ),
    queryable.query(
      `select id,name,min_selections,max_selections,sort_order
        from restaurant_product_addon_groups
        where organization_id=$1 and product_id=$2 and is_active=true
        order by sort_order,name`,
      [orgId, productId]
    ),
    queryable.query(
      `select id,addon_group_id,name,price,sort_order
        from restaurant_product_addons
        where organization_id=$1 and product_id=$2 and is_active=true
        order by sort_order,name`,
      [orgId, productId]
    )
  ]);
  return {
    product_id: productId,
    version: Number(optionSet.rows[0].version),
    variants: variants.rows,
    addon_groups: groups.rows.map(group => ({
      ...group,
      addons: addons.rows.filter(addon => addon.addon_group_id === group.id)
    }))
  };
}

async function inTransaction(pool, orgId, callback) {
  if (!pool || typeof pool.connect !== "function") {
    throw operationError("DATABASE_NOT_CONFIGURED", "Database is not configured.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize every write against business-mode changes and re-check under the same lock.
    const organization = await client.query(
      "select business_mode from organizations where id=$1 for update",
      [orgId]
    );
    if (!organization.rowCount) {
      throw operationError("ORGANIZATION_NOT_FOUND", "Organization not found.");
    }
    if (organization.rows[0].business_mode !== "restaurant") {
      throw operationError("RESTAURANT_MODE_REQUIRED",
        "Tables are available only when this organization is in Restaurant mode.");
    }
    const value = await callback(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* preserve the operation error */ }
    throw error;
  } finally {
    client.release();
  }
}

export async function deductRestaurantRecipeMaterials(client, {
  orgId, storeId, billableItems, invoiceId, userId, req
}) {
  const quantities = new Map();
  for (const item of billableItems) {
    if (!item.product_id || Number(item.quantity) <= 0) continue;
    const key = item.product_id;
    quantities.set(key, (quantities.get(key) || 0n) + decimalToUnits(item.quantity));
  }
  if (!quantities.size) return [];
  const productIds = [...quantities.keys()].sort();
  const recipes = await client.query(
    `select p.id product_id,ri.raw_material_id,m.name material_name,m.unit_code,
      ri.quantity_per_product
      from restaurant_product_recipe_items ri
      join restaurant_product_recipes r
        on r.organization_id=ri.organization_id and r.id=ri.recipe_id
      join products p on p.organization_id=r.organization_id and p.id=r.product_id
      join restaurant_raw_materials m
        on m.organization_id=ri.organization_id and m.id=ri.raw_material_id and m.is_active=true
      where ri.organization_id=$1 and p.id=any($2::uuid[])
      order by ri.raw_material_id,p.id`,
    [orgId, productIds]
  );
  const required = new Map();
  for (const row of recipes.rows) {
    // Both operands use four decimal places; divide by the scale to keep the
    // resulting ingredient quantity in NUMERIC(19,4) units (rounded half-up).
    const amountUnits = (
      decimalToUnits(row.quantity_per_product) * quantities.get(row.product_id) + 5000n
    ) / 10000n;
    const existing = required.get(row.raw_material_id);
    if (existing) existing.quantityUnits += amountUnits;
    else required.set(row.raw_material_id, {
      raw_material_id: row.raw_material_id, name: row.material_name,
      unit_code: row.unit_code, quantityUnits: amountUnits
    });
  }
  const deductions = [...required.values()].sort((a,b) =>
    String(a.raw_material_id).localeCompare(String(b.raw_material_id)));
  if (!deductions.length) return [];
  const ids = deductions.map(item => item.raw_material_id);
  const balances = await client.query(
    `select b.raw_material_id,b.quantity
      from restaurant_raw_material_balances b
      where b.organization_id=$1 and b.store_id=$2 and b.raw_material_id=any($3::uuid[])
      order by b.raw_material_id for update`,
    [orgId, storeId, ids]
  );
  const available = new Map(balances.rows.map(row => [row.raw_material_id, decimalToUnits(row.quantity)]));
  for (const item of deductions) {
    const currentUnits = available.get(item.raw_material_id) || 0n;
    if (currentUnits < item.quantityUnits) {
      const current = unitsToDecimal(currentUnits);
      const requested = unitsToDecimal(item.quantityUnits);
      throw Object.assign(operationError(
        "INSUFFICIENT_RAW_MATERIAL",
        "Not enough " + item.name + " to complete this bill.",
        { raw_material_id: item.raw_material_id, material: item.name,
          available: Number(current), requested: Number(requested), unit_code: item.unit_code }
      ), { material: item.name, available: Number(current), requested: Number(requested), unit_code: item.unit_code });
    }
  }
  for (const item of deductions) {
    const currentUnits = available.get(item.raw_material_id) || 0n;
    const nextUnits = currentUnits - item.quantityUnits;
    const current = unitsToDecimal(currentUnits);
    const next = unitsToDecimal(nextUnits);
    const requested = unitsToDecimal(item.quantityUnits);
    await client.query(
      `insert into restaurant_raw_material_balances
        (organization_id,store_id,raw_material_id,quantity)
        values($1,$2,$3,$4)
        on conflict(organization_id,store_id,raw_material_id)
        do update set quantity=excluded.quantity,
          version=restaurant_raw_material_balances.version+1,updated_at=now()`,
      [orgId, storeId, item.raw_material_id, next]
    );
    await client.query(
      `insert into restaurant_raw_material_movements
        (organization_id,store_id,raw_material_id,movement_type,quantity,
         reference_type,reference_id,reason,created_by)
        values($1,$2,$3,'recipe_deduction',$4,'invoice',$5,$6,$7)`,
      [orgId, storeId, item.raw_material_id, unitsToDecimal(-item.quantityUnits), invoiceId,
       "Restaurant recipe deduction for invoice " + invoiceId, userId]
    );
    await audit(client, req, "recipe_deduction", "restaurant_raw_material",
      item.raw_material_id, { quantity: current }, { quantity: next, invoice_id: invoiceId });
  }
  return deductions.map(item => ({
    raw_material_id: item.raw_material_id, name: item.name,
    quantity: Number(unitsToDecimal(item.quantityUnits)), unit_code: item.unit_code
  }));
}

async function audit(client, req, action, entityType, entityId, beforeData, afterData) {
  await client.query(
    "insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) values($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8,$9)",
    [
      req.user.orgId, req.user.sub, action, entityType, entityId,
      beforeData == null ? null : JSON.stringify(beforeData),
      afterData == null ? null : JSON.stringify(afterData),
      req.ip || null, req.get("user-agent") || null
    ]
  );
}

async function activeStore(client, orgId, storeId) {
  const result = storeId
    ? await client.query(
        "select id from stores where organization_id=$1 and id=$2 and is_active=true",
        [orgId, storeId])
    : await client.query(
        "select id from stores where organization_id=$1 and is_active=true order by created_at limit 1",
        [orgId]);
  if (!result.rowCount) throw operationError("STORE_NOT_FOUND", "Active store not found.");
  return result.rows[0].id;
}

async function lockOpenOrder(client, orgId, orderId) {
  const result = await client.query(
    "select * from restaurant_orders where organization_id=$1 and id=$2 for update",
    [orgId, orderId]);
  if (!result.rowCount) throw operationError("ORDER_NOT_FOUND", "Restaurant order not found.");
  const order = result.rows[0];
  if (order.status !== "open") {
    throw operationError("ORDER_NOT_OPEN", "Only an open restaurant order can be changed.");
  }
  return order;
}

async function loadOrder(pool, orgId, orderId) {
  const orderResult = await pool.query(
    `select o.*,t.table_number,t.area,t.capacity,coalesce(o.customer_name,c.name,'Walk-in customer') customer_name,
      inv.invoice_number,inv.status invoice_status,inv.grand_total invoice_grand_total,inv.paid_total invoice_paid_total,
      inv.tax_total invoice_tax_total,inv.discount_total invoice_discount_total,inv.subtotal invoice_subtotal,inv.tax_snapshot invoice_tax_snapshot
    from restaurant_orders o
    left join restaurant_tables t on t.organization_id=o.organization_id and t.id=o.table_id
    left join customers c on c.organization_id=o.organization_id and c.id=o.customer_id
    left join invoices inv on inv.organization_id=o.organization_id and inv.id=o.invoice_id
    where o.organization_id=$1 and o.id=$2`,
    [orgId, orderId]);
  if (!orderResult.rowCount) throw operationError("ORDER_NOT_FOUND", "Restaurant order not found.");
  const items = await pool.query(
    "select i.*,greatest(i.quantity-i.sent_quantity,0) unsent_quantity," +
    "greatest(i.sent_quantity-i.cancelled_quantity,0) cancellable_quantity " +
    "from restaurant_order_items i where i.organization_id=$1 and i.order_id=$2 order by i.created_at,i.id",
    [orgId, orderId]);
  const kots = await pool.query(
    "select * from restaurant_kots where organization_id=$1 and order_id=$2 order by kot_number",
    [orgId, orderId]);
  return { order: orderResult.rows[0], items: items.rows, kots: kots.rows };
}

export function createRestaurantAccessMiddleware({ pool, fail, requiredPermissions = ["tables"] }) {
  return async function restaurantAccess(req, res, next) {
    if (!pool) return fail(res, 503, "DATABASE_NOT_CONFIGURED", "Database is not configured.");
    try {
      // Read from PostgreSQL on every restaurant request; never trust token or UI mode.
      const result = await pool.query(
        "select business_mode from organizations where id=$1",
        [req.user.orgId]);
      if (!result.rowCount) return fail(res, 404, "ORGANIZATION_NOT_FOUND", "Organization not found.");
      if (result.rows[0].business_mode !== "restaurant") {
        return fail(res, 403, "RESTAURANT_MODE_REQUIRED",
          "Tables are available only when this organization is in Restaurant mode.");
      }
      if (req.user.role !== "owner" &&
          !(Array.isArray(req.user.permissions) &&
            requiredPermissions.some((permission) => req.user.permissions.includes(permission)))) {
        return fail(res, 403, "FORBIDDEN",
          requiredPermissions.includes("kitchen")
            ? "Your account needs the Tables or Kitchen permission to access restaurant kitchen tickets."
            : "Your account needs the Tables permission to access restaurant tables.");
      }
      return next();
    } catch (error) {
      return fail(res, 503, "RESTAURANT_MODE_CHECK_FAILED",
        "Unable to verify the organization's Restaurant mode.");
    }
  };
}

export function buildTokenDisplayStatus({ orderStatus, kotStatuses = [] }) {
  if (orderStatus === "closed" || (kotStatuses.length > 0 && kotStatuses.every(status => status === "served"))) return "completed";
  if (kotStatuses.includes("ready")) return "ready";
  if (kotStatuses.includes("preparing")) return "preparing";
  return "received";
}

export function createRestaurantService({ pool, executeSale, saleHelpers, ensureSaleSchema }) {
  return {
    async restaurantReports({ orgId, filters }) {
      const values = [orgId, filters.from_date, filters.to_date];
      const clauses = [
        "o.organization_id=$1",
        "o.created_at >= $2::date",
        "o.created_at < ($3::date + interval '1 day')",
        "o.status in ('billed','closed')",
        "o.invoice_id is not null"
      ];
      if (filters.order_type) {
        values.push(filters.order_type);
        clauses.push("o.order_type=$4");
      }
      const where = clauses.join(" and ");
      const [summary, channels, payments, items] = await Promise.all([
        pool.query(
          `select count(*)::int order_count,
            coalesce(sum(i.grand_total),0)::numeric(18,4) sales_total,
            coalesce(sum(i.paid_total),0)::numeric(18,4) paid_total,
            coalesce(avg(i.grand_total),0)::numeric(18,4) average_bill
          from restaurant_orders o
          join invoices i on i.organization_id=o.organization_id and i.id=o.invoice_id
          where ${where}`,
          values
        ),
        pool.query(
          `select o.order_type,count(*)::int order_count,
            coalesce(sum(i.grand_total),0)::numeric(18,4) sales_total
          from restaurant_orders o
          join invoices i on i.organization_id=o.organization_id and i.id=o.invoice_id
          where ${where}
          group by o.order_type order by o.order_type`,
          values
        ),
        pool.query(
          `select p.method,count(*)::int payment_count,
            coalesce(sum(p.amount),0)::numeric(18,4) amount
          from payments p
          join invoices i on i.organization_id=p.organization_id and i.id=p.invoice_id
          join restaurant_orders o on o.organization_id=i.organization_id and o.invoice_id=i.id
          where ${where} and p.status='paid'
          group by p.method order by p.method`,
          values
        ),
        pool.query(
          `select ii.product_id,ii.description product_name,
            coalesce(sum(ii.quantity),0)::numeric(18,4) quantity,
            coalesce(sum(ii.line_total),0)::numeric(18,4) sales_total
          from invoice_items ii
          join invoices i on i.id=ii.invoice_id
          join restaurant_orders o on o.organization_id=i.organization_id and o.invoice_id=i.id
          where ${where}
          group by ii.product_id,ii.description
          order by sales_total desc,product_name
          limit 20`,
          values
        )
      ]);
      return {
        from_date: filters.from_date,
        to_date: filters.to_date,
        summary: summary.rows[0] || { order_count: 0, sales_total: "0", paid_total: "0", average_bill: "0" },
        channels: channels.rows,
        payments: payments.rows,
        items: items.rows
      };
    },

    async listMenuOptions(orgId) {
      const products = await pool.query(
        `select p.id product_id,p.name product_name,p.selling_price,coalesce(os.version,0)::int version
          from products p
          left join restaurant_product_option_sets os
            on os.organization_id=p.organization_id and os.product_id=p.id
          where p.organization_id=$1 and p.is_active=true
          order by p.name,p.id`,
        [orgId]
      );
      if (!products.rowCount) return { items: [] };
      const productIds = products.rows.map(product => product.product_id);
      const [variants, groups, addons] = await Promise.all([
        pool.query(
          `select id,product_id,name,price,sort_order from restaurant_product_variants
            where organization_id=$1 and product_id=any($2::uuid[]) and is_active=true
            order by sort_order,name`,
          [orgId, productIds]
        ),
        pool.query(
          `select id,product_id,name,min_selections,max_selections,sort_order
            from restaurant_product_addon_groups
            where organization_id=$1 and product_id=any($2::uuid[]) and is_active=true
            order by sort_order,name`,
          [orgId, productIds]
        ),
        pool.query(
          `select id,product_id,addon_group_id,name,price,sort_order from restaurant_product_addons
            where organization_id=$1 and product_id=any($2::uuid[]) and is_active=true
            order by sort_order,name`,
          [orgId, productIds]
        )
      ]);
      return {
        items: products.rows.map(product => ({
          ...product,
          variants: variants.rows.filter(variant => variant.product_id === product.product_id),
          addon_groups: groups.rows
            .filter(group => group.product_id === product.product_id)
            .map(group => ({
              ...group,
              addons: addons.rows.filter(addon => addon.addon_group_id === group.id)
            }))
        }))
      };
    },

    async saveMenuOptions({ orgId, userId, productId, body, req }) {
      const requestSnapshot = {
        version: Number(body.version),
        variants: body.variants,
        addon_groups: body.addon_groups
      };
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select product_id,request_snapshot,response_snapshot
            from restaurant_product_option_requests
            where organization_id=$1 and idempotency_key=$2
            for update`,
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          if (prior.rows[0].product_id !== productId ||
              stableJson(prior.rows[0].request_snapshot) !== stableJson(requestSnapshot)) {
            throw operationError("IDEMPOTENCY_CONFLICT",
              "This menu option idempotency key was already used for a different change.");
          }
          return { option_set: prior.rows[0].response_snapshot, idempotent: true };
        }
        const product = await client.query(
          `select id from products
            where organization_id=$1 and id=$2 and is_active=true
            for update`,
          [orgId, productId]
        );
        if (!product.rowCount) throw operationError("PRODUCT_NOT_FOUND", "Active menu product not found.");
        const current = await client.query(
          `select * from restaurant_product_option_sets
            where organization_id=$1 and product_id=$2
            for update`,
          [orgId, productId]
        );
        const currentVersion = current.rowCount ? Number(current.rows[0].version) : 0;
        if (currentVersion !== Number(body.version)) {
          throw operationError("VERSION_CONFLICT",
            "Menu options changed while you were editing. Reload before saving.",
            { current_version: currentVersion });
        }
        const before = current.rowCount ? await loadMenuOptionSet(client, orgId, productId) : null;
        if (current.rowCount) {
          await client.query(
            `update restaurant_product_option_sets
              set version=version+1,updated_by=$3,updated_at=now()
              where organization_id=$1 and product_id=$2`,
            [orgId, productId, userId]
          );
        } else {
          await client.query(
            `insert into restaurant_product_option_sets(organization_id,product_id,created_by,updated_by)
              values($1,$2,$3,$3)`,
            [orgId, productId, userId]
          );
        }
        const optionSet = await client.query(
          `select id from restaurant_product_option_sets
            where organization_id=$1 and product_id=$2`,
          [orgId, productId]
        );
        const optionSetId = optionSet.rows[0].id;
        await client.query(
          `delete from restaurant_product_variants
            where organization_id=$1 and option_set_id=$2`,
          [orgId, optionSetId]
        );
        await client.query(
          `delete from restaurant_product_addon_groups
            where organization_id=$1 and option_set_id=$2`,
          [orgId, optionSetId]
        );
        for (const variant of body.variants) {
          const values = [orgId, optionSetId, productId, variant.name, variant.price, variant.sort_order];
          if (variant.id) {
            await client.query(
              `insert into restaurant_product_variants(id,organization_id,option_set_id,product_id,name,price,sort_order)
                values($1,$2,$3,$4,$5,$6,$7)`,
              [variant.id, ...values]
            );
          } else {
            await client.query(
              `insert into restaurant_product_variants(organization_id,option_set_id,product_id,name,price,sort_order)
                values($1,$2,$3,$4,$5,$6)`,
              values
            );
          }
        }
        for (const group of body.addon_groups) {
          const groupValues = [orgId, optionSetId, productId, group.name,
            group.min_selections, group.max_selections, group.sort_order];
          let groupId;
          if (group.id) {
            const inserted = await client.query(
              `insert into restaurant_product_addon_groups
                (id,organization_id,option_set_id,product_id,name,min_selections,max_selections,sort_order)
                values($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
              [group.id, ...groupValues]
            );
            groupId = inserted.rows[0].id;
          } else {
            const inserted = await client.query(
              `insert into restaurant_product_addon_groups
                (organization_id,option_set_id,product_id,name,min_selections,max_selections,sort_order)
                values($1,$2,$3,$4,$5,$6,$7) returning id`,
              groupValues
            );
            groupId = inserted.rows[0].id;
          }
          for (const addon of group.addons) {
            const addonValues = [orgId, groupId, productId, addon.name, addon.price, addon.sort_order];
            if (addon.id) {
              await client.query(
                `insert into restaurant_product_addons
                  (id,organization_id,addon_group_id,product_id,name,price,sort_order)
                  values($1,$2,$3,$4,$5,$6,$7)`,
                [addon.id, ...addonValues]
              );
            } else {
              await client.query(
                `insert into restaurant_product_addons
                  (organization_id,addon_group_id,product_id,name,price,sort_order)
                  values($1,$2,$3,$4,$5,$6)`,
                addonValues
              );
            }
          }
        }
        const after = await loadMenuOptionSet(client, orgId, productId);
        await client.query(
          `insert into restaurant_product_option_requests
            (organization_id,product_id,idempotency_key,request_snapshot,response_snapshot,created_by)
            values($1,$2,$3,$4::jsonb,$5::jsonb,$6)`,
          [orgId, productId, body.idempotency_key, JSON.stringify(requestSnapshot), JSON.stringify(after), userId]
        );
        await audit(client, req, "update", "restaurant_product_options", productId, before, after);
        return { option_set: after, idempotent: false };
      });
    },

    async createServiceOrder({ orgId, userId, body, req }) {
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select * from restaurant_orders where organization_id=$1 and idempotency_key=$2 for update`,
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          const order = prior.rows[0];
          if (order.order_type !== body.order_type || order.customer_name !== body.customer_name ||
              order.customer_phone !== body.customer_phone || (order.delivery_address || null) !== (body.delivery_address || null)) {
            throw operationError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for a different order.");
          }
          return { order, idempotent: true };
        }
        const storeId = await activeStore(client, orgId);
        const dateResult = await client.query(
          `select (now() at time zone coalesce(timezone,'Asia/Kolkata'))::date token_date
            from organizations where id=$1`,
          [orgId]
        );
        const tokenDate = dateResult.rows[0].token_date;
        const tokenResult = await client.query(
          `insert into restaurant_daily_tokens(organization_id,store_id,token_date,last_token)
            values($1,$2,$3,1)
            on conflict(organization_id,store_id,token_date)
            do update set last_token=restaurant_daily_tokens.last_token+1,updated_at=now()
            returning last_token`,
          [orgId,storeId,tokenDate]
        );
        const inserted = await client.query(
          `insert into restaurant_orders
            (organization_id,store_id,table_id,order_type,customer_name,customer_phone,
             delivery_address,token_date,token_number,idempotency_key,created_by)
            values($1,$2,null,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,
          [orgId,storeId,body.order_type,body.customer_name,body.customer_phone,
           body.order_type==="delivery"?body.delivery_address:null,tokenDate,
           Number(tokenResult.rows[0].last_token),body.idempotency_key,userId]
        );
        const order=inserted.rows[0];
        await audit(client,req,"create","restaurant_order",order.id,null,order);
        return {order,idempotent:false};
      });
    },

    async listOrders({ orgId, filters }) {
      const values=[orgId],clauses=["o.organization_id=$1"];
      if(filters.status){values.push(filters.status);clauses.push(`o.status=$${values.length}`);}
      if(filters.order_type){values.push(filters.order_type);clauses.push(`o.order_type=$${values.length}`);}
      if(filters.from_date){values.push(filters.from_date);clauses.push(`o.created_at >= $${values.length}::date`);}
      if(filters.to_date){values.push(filters.to_date);clauses.push(`o.created_at < ($${values.length}::date + interval '1 day')`);}
      if(filters.search){values.push(`%${filters.search}%`);clauses.push(`(o.customer_name ilike $${values.length} or o.customer_phone ilike $${values.length} or o.token_number::text ilike $${values.length} or t.table_number ilike $${values.length})`);}
      const result=await pool.query(
        `select o.id,o.store_id,o.table_id,o.order_type,o.customer_name,o.customer_phone,
          o.delivery_address,o.token_date,o.token_number,o.status,o.created_at,o.version,
          t.table_number,count(distinct oi.id)::int item_count,
          coalesce(sum(oi.quantity*oi.unit_price_snapshot),0)::numeric(18,4) order_total
        from restaurant_orders o
        left join restaurant_tables t on t.organization_id=o.organization_id and t.id=o.table_id
        left join restaurant_order_items oi on oi.organization_id=o.organization_id and oi.order_id=o.id
        where ${clauses.join(" and ")}
        group by o.id,t.table_number order by o.created_at desc,o.id desc limit 200`,
        values
      );
      return {items:result.rows};
    },

    async listTables(orgId) {
      const result = await pool.query(
        `select t.*,o.id active_order_id,o.status active_order_status,
          coalesce((select count(*) from restaurant_order_items oi where oi.organization_id=t.organization_id and oi.order_id=o.id),0)::int item_count,
          exists(
            select 1 from restaurant_kots rk
            join restaurant_orders ro on ro.organization_id=rk.organization_id and ro.id=rk.order_id
            where rk.organization_id=t.organization_id and rk.table_id=t.id
              and ro.status in ('open','billed') and rk.status='ready'
          ) ready_kot,
          i.id active_invoice_id,coalesce(i.grand_total-greatest(i.paid_total,
            coalesce((select sum(p.amount) from payments p where p.organization_id=o.organization_id and p.invoice_id=i.id and p.status='paid'),0)+
            coalesce((select sum(cp.amount) from customer_payments cp where cp.organization_id=o.organization_id and cp.invoice_id=i.id),0))-
            coalesce((select sum(r.total) from returns r where r.organization_id=o.organization_id and r.invoice_id=i.id and r.status='completed'),0),0) active_invoice_balance
        from restaurant_tables t
        left join restaurant_orders o on o.organization_id=t.organization_id and o.table_id=t.id and o.status in ('open','billed')
        left join invoices i on i.organization_id=o.organization_id and i.id=o.invoice_id
        where t.organization_id=$1 and t.is_active=true order by t.sort_order,t.table_number`,
        [orgId]);
      return { items: result.rows };
    },

    async createTable({ orgId, userId, body, req }) {
      return inTransaction(pool, orgId, async (client) => {
        const storeId = await activeStore(client, orgId, body.store_id);
        const result = await client.query(
          "insert into restaurant_tables(organization_id,store_id,table_number,capacity,area,sort_order,created_by) " +
          "values($1,$2,$3,$4,$5,$6,$7) returning *",
          [orgId, storeId, body.table_number, body.capacity, body.area, body.sort_order, userId]);
        const table = result.rows[0];
        await audit(client, req, "create", "restaurant_table", table.id, null, table);
        return table;
      });
    },

    async updateTable({ orgId, tableId, body, req }) {
      return inTransaction(pool, orgId, async (client) => {
        const beforeResult = await client.query(
          "select * from restaurant_tables where organization_id=$1 and id=$2 and is_active=true for update",
          [orgId, tableId]);
        if (!beforeResult.rowCount) throw operationError("TABLE_NOT_FOUND", "Table not found.");
        const before = beforeResult.rows[0];
        const keys = Object.keys(body).filter((key) => body[key] !== undefined);
        const sets = keys.map((key, index) => key + "=$" + (index + 3)).join(",");
        const result = await client.query(
          "update restaurant_tables set " + sets +
          ",version=version+1,updated_at=now() where organization_id=$1 and id=$2 returning *",
          [orgId, tableId, ...keys.map((key) => body[key])]);
        await audit(client, req, "update", "restaurant_table", tableId, before, result.rows[0]);
        return result.rows[0];
      });
    },

    async moveOpenOrder({ orgId, orderId, body, req }) {
      const snapshot = { order_id: orderId, target_table_id: body.target_table_id,
        order_version: body.order_version, source_table_version: body.source_table_version,
        target_table_version: body.target_table_version };
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select operation_type,request_snapshot,response_snapshot from restaurant_table_operation_requests
            where organization_id=$1 and idempotency_key=$2 for update`,
          [orgId, body.idempotency_key]);
        if (prior.rowCount) {
          if (prior.rows[0].operation_type !== "move" ||
              stableJson(prior.rows[0].request_snapshot) !== stableJson(snapshot)) {
            throw operationError("IDEMPOTENCY_CONFLICT", "Idempotency key was used for another operation.");
          }
          return { ...prior.rows[0].response_snapshot, idempotent: true };
        }
        const found = await client.query(
          "select * from restaurant_orders where organization_id=$1 and id=$2", [orgId, orderId]);
        if (!found.rowCount) throw operationError("ORDER_NOT_FOUND", "Restaurant order not found.");
        const before = found.rows[0];
        if (before.status !== "open" || before.order_type !== "dine_in" || !before.table_id) {
          throw operationError("ORDER_NOT_OPEN", "Only an open dine-in order can be moved.");
        }
        if (before.table_id === body.target_table_id) throw operationError("SAME_TABLE", "Choose another table.");
        const ids = [before.table_id, body.target_table_id].sort();
        const tables = await client.query(
          `select * from restaurant_tables where organization_id=$1 and id=any($2::uuid[])
            and is_active=true order by id for update`, [orgId, ids]);
        if (tables.rowCount !== 2) throw operationError("TABLE_NOT_FOUND", "Source or destination table is unavailable.");
        const byId = new Map(tables.rows.map(row => [row.id,row]));
        const source = byId.get(before.table_id), target = byId.get(body.target_table_id);
        if (source.store_id !== target.store_id) throw operationError("TABLE_STORE_MISMATCH", "Tables must belong to the same store.");
        if (Number(source.version)!==body.source_table_version || Number(target.version)!==body.target_table_version) {
          throw operationError("VERSION_CONFLICT", "A table changed. Refresh the floor and try again.");
        }
        const locked = await client.query(
          "select * from restaurant_orders where organization_id=$1 and id=$2 for update", [orgId,orderId]);
        const order = locked.rows[0];
        if (!order || order.status!=="open" || order.table_id!==source.id || Number(order.version)!==body.order_version) {
          throw operationError("VERSION_CONFLICT", "The order changed. Refresh and try again.");
        }
        const occupied = await client.query(
          "select id from restaurant_orders where organization_id=$1 and table_id=$2 and status in ('open','billed') for update",
          [orgId,target.id]);
        if (occupied.rowCount) throw operationError("TARGET_TABLE_OCCUPIED", "Destination table is not free.");
        const changed = await client.query(
          `update restaurant_orders set table_id=$3,version=version+1,updated_at=now()
            where organization_id=$1 and id=$2 and version=$4 and status='open' returning *`,
          [orgId,orderId,target.id,body.order_version]);
        if (!changed.rowCount) throw operationError("VERSION_CONFLICT", "The order changed. Refresh and try again.");
        const tableUpdates = await client.query(
          `update restaurant_tables set version=version+1,updated_at=now()
            where organization_id=$1 and id=any($2::uuid[]) returning *`, [orgId,ids]);
        const response = { order: changed.rows[0], source_table_id: source.id, target_table_id: target.id };
        await client.query(
          `insert into restaurant_table_operation_requests
            (organization_id,operation_type,idempotency_key,request_snapshot,response_snapshot,created_by)
            values($1,'move',$2,$3::jsonb,$4::jsonb,$5)`,
          [orgId,body.idempotency_key,JSON.stringify(snapshot),JSON.stringify(response),req.user.sub]);
        await audit(client,req,"move_order","restaurant_order",orderId,{order:before,source_table:source},
          {order:changed.rows[0],target_table:target});
        for (const table of tableUpdates.rows) {
          await audit(client,req,"move_order","restaurant_table",table.id,
            table.id===source.id?source:target,table);
        }
        return response;
      });
    },

    async mergeOpenOrders({ orgId, sourceOrderId, body, req }) {
      const snapshot = { source_order_id:sourceOrderId,target_order_id:body.target_order_id,
        source_order_version:body.source_order_version,target_order_version:body.target_order_version,
        source_table_version:body.source_table_version,target_table_version:body.target_table_version };
      return inTransaction(pool,orgId,async client=>{
        const prior=await client.query(
          `select operation_type,request_snapshot,response_snapshot from restaurant_table_operation_requests
            where organization_id=$1 and idempotency_key=$2 for update`,[orgId,body.idempotency_key]);
        if(prior.rowCount){
          if(prior.rows[0].operation_type!=="merge"||stableJson(prior.rows[0].request_snapshot)!==stableJson(snapshot))
            throw operationError("IDEMPOTENCY_CONFLICT","Idempotency key was used for another operation.");
          return {...prior.rows[0].response_snapshot,idempotent:true};
        }
        if(sourceOrderId===body.target_order_id) throw operationError("SAME_ORDER","Choose two different orders.");
        const orderIds=[sourceOrderId,body.target_order_id].sort();
        const initial=await client.query(
          "select * from restaurant_orders where organization_id=$1 and id=any($2::uuid[]) order by id",
          [orgId,orderIds]);
        if(initial.rowCount!==2) throw operationError("ORDER_NOT_FOUND","Source or destination order not found.");
        const initialById=new Map(initial.rows.map(row=>[row.id,row]));
        const sourceBefore=initialById.get(sourceOrderId),targetBefore=initialById.get(body.target_order_id);
        if(sourceBefore.status!=="open"||targetBefore.status!=="open"||
          sourceBefore.order_type!=="dine_in"||targetBefore.order_type!=="dine_in"||
          !sourceBefore.table_id||!targetBefore.table_id)
          throw operationError("ORDER_NOT_OPEN","Both orders must be open dine-in orders.");
        if(sourceBefore.table_id===targetBefore.table_id) throw operationError("SAME_TABLE","Orders must be on different tables.");
        const tableIds=[sourceBefore.table_id,targetBefore.table_id].sort();
        const tableResult=await client.query(
          `select * from restaurant_tables where organization_id=$1 and id=any($2::uuid[])
            and is_active=true order by id for update`,[orgId,tableIds]);
        if(tableResult.rowCount!==2) throw operationError("TABLE_NOT_FOUND","Source or destination table is unavailable.");
        const tableMap=new Map(tableResult.rows.map(row=>[row.id,row]));
        const sourceTable=tableMap.get(sourceBefore.table_id),targetTable=tableMap.get(targetBefore.table_id);
        if(sourceTable.store_id!==targetTable.store_id) throw operationError("TABLE_STORE_MISMATCH","Tables must belong to the same store.");
        if(Number(sourceTable.version)!==body.source_table_version||Number(targetTable.version)!==body.target_table_version)
          throw operationError("VERSION_CONFLICT","A table changed. Refresh the floor and try again.");
        const locked=await client.query(
          `select * from restaurant_orders where organization_id=$1 and id=any($2::uuid[])
            order by id for update`,[orgId,orderIds]);
        const orderMap=new Map(locked.rows.map(row=>[row.id,row]));
        const source=orderMap.get(sourceOrderId),target=orderMap.get(body.target_order_id);
        if(locked.rowCount!==2||source.status!=="open"||target.status!=="open"||
          source.table_id!==sourceTable.id||target.table_id!==targetTable.id||
          Number(source.version)!==body.source_order_version||Number(target.version)!==body.target_order_version)
          throw operationError("VERSION_CONFLICT","Both orders must remain open and unchanged.");
        const moved=await client.query(
          `update restaurant_order_items set order_id=$3,version=version+1,updated_at=now()
            where organization_id=$1 and order_id=$2 returning id`,[orgId,sourceOrderId,body.target_order_id]);
        const closed=await client.query(
          `update restaurant_orders set status='closed',closed_at=now(),version=version+1,updated_at=now()
            where organization_id=$1 and id=$2 and status='open' and version=$3 returning *`,
          [orgId,sourceOrderId,body.source_order_version]);
        if(!closed.rowCount) throw operationError("VERSION_CONFLICT","Source order changed.");
        const changedTarget=await client.query(
          `update restaurant_orders set version=version+1,updated_at=now()
            where organization_id=$1 and id=$2 and status='open' and version=$3 returning *`,
          [orgId,body.target_order_id,body.target_order_version]);
        if(!changedTarget.rowCount) throw operationError("VERSION_CONFLICT","Destination order changed.");
        const changedTables=await client.query(
          `update restaurant_tables set version=version+1,updated_at=now()
            where organization_id=$1 and id=any($2::uuid[]) returning *`,[orgId,tableIds]);
        const response={source_order:closed.rows[0],target_order:changedTarget.rows[0],
          moved_item_count:moved.rowCount,source_table_id:sourceTable.id,target_table_id:targetTable.id,
          kot_history_order_id:sourceOrderId};
        await client.query(
          `insert into restaurant_table_operation_requests
            (organization_id,operation_type,idempotency_key,request_snapshot,response_snapshot,created_by)
            values($1,'merge',$2,$3::jsonb,$4::jsonb,$5)`,
          [orgId,body.idempotency_key,JSON.stringify(snapshot),JSON.stringify(response),req.user.sub]);
        await audit(client,req,"merge_source_order","restaurant_order",sourceOrderId,
          {order:sourceBefore,table:sourceTable},{order:closed.rows[0],moved_item_count:moved.rowCount});
        await audit(client,req,"merge_target_order","restaurant_order",body.target_order_id,
          {order:targetBefore,table:targetTable},{order:changedTarget.rows[0],moved_item_count:moved.rowCount});
        for(const table of changedTables.rows){
          await audit(client,req,"merge_table","restaurant_table",table.id,
            table.id===sourceTable.id?sourceTable:targetTable,table);
        }
        return response;
      });
    },

    async archiveTable({ orgId, tableId, req }) {
      return inTransaction(pool, orgId, async (client) => {
        const table = await client.query(
          "select * from restaurant_tables where organization_id=$1 and id=$2 and is_active=true for update",
          [orgId, tableId]);
        if (!table.rowCount) throw operationError("TABLE_NOT_FOUND", "Table not found.");
        const active = await client.query(
          "select id from restaurant_orders where organization_id=$1 and table_id=$2 and status in ('open','billed') limit 1",
          [orgId, tableId]);
        if (active.rowCount) throw operationError("TABLE_HAS_ACTIVE_ORDER",
          "This table cannot be archived while an order is open or billed.");
        const updated = await client.query(
          "update restaurant_tables set is_active=false,version=version+1,updated_at=now() where organization_id=$1 and id=$2 returning *",
          [orgId, tableId]);
        await audit(client, req, "archive", "restaurant_table", tableId, table.rows[0], updated.rows[0]);
        return { ok: true };
      });
    },

    async openTable({ orgId, userId, tableId, body, req }) {
      return inTransaction(pool, orgId, async (client) => {
        if (body.idempotency_key) {
          const prior = await client.query(
            "select * from restaurant_orders where organization_id=$1 and idempotency_key=$2",
            [orgId, body.idempotency_key]);
          if (prior.rowCount) {
            if (prior.rows[0].table_id !== tableId) {
              throw operationError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for another table.");
            }
            return { order: prior.rows[0], idempotent: true };
          }
        }
        const tableResult = await client.query(
          "select * from restaurant_tables where organization_id=$1 and id=$2 and is_active=true for update",
          [orgId, tableId]);
        if (!tableResult.rowCount) throw operationError("TABLE_NOT_FOUND", "Active table not found.");
        const table = tableResult.rows[0];
        const existing = await client.query(
          "select * from restaurant_orders where organization_id=$1 and table_id=$2 and status in ('open','billed') for update",
          [orgId, tableId]);
        if (existing.rowCount) {
          if (existing.rows[0].status === "open") return { order: existing.rows[0], existing: true };
          throw operationError("TABLE_HAS_BILLED_ORDER",
            "This table already has a billed order. Complete its table session before opening another order.");
        }
        if (body.customer_id) {
          const customer = await client.query(
            "select id from customers where organization_id=$1 and id=$2",
            [orgId, body.customer_id]);
          if (!customer.rowCount) throw operationError("CUSTOMER_NOT_FOUND", "Customer not found.");
        }
        const result = await client.query(
          "insert into restaurant_orders(organization_id,store_id,table_id,customer_id,idempotency_key,created_by) " +
          "values($1,$2,$3,$4,$5,$6) returning *",
          [orgId, table.store_id, tableId, body.customer_id || null, body.idempotency_key || null, userId]);
        await audit(client, req, "create", "restaurant_order", result.rows[0].id, null, result.rows[0]);
        return { order: result.rows[0], idempotent: false };
      });
    },

    async currentTableOrder({ orgId, tableId }) {
      const result = await pool.query(
        "select id from restaurant_orders where organization_id=$1 and table_id=$2 and status in ('open','billed') order by created_at desc limit 1",
        [orgId, tableId]);
      if (!result.rowCount) return { order: null, items: [], kots: [] };
      return loadOrder(pool, orgId, result.rows[0].id);
    },

    async getOrder({ orgId, orderId }) {
      return loadOrder(pool, orgId, orderId);
    },

    async addItem({ orgId, userId, orderId, body, req }) {
      return inTransaction(pool, orgId, async client => {
        const selectedAddonIds = Array.isArray(body.addon_ids) ? body.addon_ids : [];
        const selectedVariantId = body.variant_id || null;
        if (body.idempotency_key) {
          const prior = await client.query(
            "select * from restaurant_order_items where organization_id=$1 and idempotency_key=$2",
            [orgId, body.idempotency_key]);
          if (prior.rowCount) {
            const row = prior.rows[0];
            const savedAddonIds = (Array.isArray(row.addons_snapshot) ? row.addons_snapshot : [])
              .map(addon => addon.id).sort();
            const requestedAddonIds = [...selectedAddonIds].sort();
            if (row.order_id !== orderId || row.product_id !== body.product_id ||
                Number(row.quantity) !== Number(body.quantity) || (row.note || null) !== (body.note || null) ||
                (row.variant_id || null) !== selectedVariantId ||
                stableJson(savedAddonIds) !== stableJson(requestedAddonIds)) {
              throw operationError("IDEMPOTENCY_CONFLICT",
                "Idempotency key was already used for a different item selection.");
            }
            return { item: row, idempotent: true };
          }
        }
        await lockOpenOrder(client, orgId, orderId);
        const product = await client.query(
          "select id,name,selling_price from products where organization_id=$1 and id=$2 and is_active=true",
          [orgId, body.product_id]);
        if (!product.rowCount) throw operationError("PRODUCT_NOT_FOUND", "Active menu product not found.");
        const optionSet = await client.query(
          `select id from restaurant_product_option_sets where organization_id=$1 and product_id=$2`,
          [orgId, body.product_id]
        );
        let variants = [];
        let addonGroups = [];
        let selectedAddons = [];
        if (optionSet.rowCount) {
          const [variantResult, groupResult] = await Promise.all([
            client.query(
              `select id,name,price from restaurant_product_variants
                where organization_id=$1 and product_id=$2 and is_active=true
                order by sort_order,name`,
              [orgId, body.product_id]
            ),
            client.query(
              `select id,name,min_selections,max_selections
                from restaurant_product_addon_groups
                where organization_id=$1 and product_id=$2 and is_active=true
                order by sort_order,name`,
              [orgId, body.product_id]
            )
          ]);
          variants = variantResult.rows;
          addonGroups = groupResult.rows;
          if (selectedAddonIds.length) {
            const addonResult = await client.query(
              `select a.id,a.addon_group_id,a.name,a.price,g.name group_name
                from restaurant_product_addons a
                join restaurant_product_addon_groups g
                  on g.organization_id=a.organization_id and g.id=a.addon_group_id
                where a.organization_id=$1 and a.product_id=$2
                  and a.id=any($3::uuid[]) and a.is_active=true and g.is_active=true
                order by g.sort_order,a.sort_order,a.name`,
              [orgId, body.product_id, selectedAddonIds]
            );
            selectedAddons = addonResult.rows;
          }
        }
        const selection = resolveMenuSelection({
          product: product.rows[0], variants, addonGroups, addons: selectedAddons,
          variantId: selectedVariantId, addonIds: selectedAddonIds
        });
        const result = await client.query(
          `insert into restaurant_order_items
            (organization_id,order_id,product_id,product_name_snapshot,unit_price_snapshot,
             quantity,note,variant_id,variant_snapshot,addons_snapshot,idempotency_key,created_by)
            values($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12)
            returning *`,
          [orgId, orderId, product.rows[0].id, product.rows[0].name,
            selection.unitPrice, body.quantity, body.note || null, selection.variantId,
            JSON.stringify(selection.variantSnapshot), JSON.stringify(selection.addonsSnapshot),
            body.idempotency_key || null, userId]);
        await client.query(
          "update restaurant_orders set version=version+1,updated_at=now() where organization_id=$1 and id=$2",
          [orgId, orderId]);
        await audit(client, req, "create", "restaurant_order_item", result.rows[0].id, null, result.rows[0]);
        return { item: result.rows[0], idempotent: false };
      });
    },

    async updateItem({ orgId, orderId, itemId, body, req }) {
      return inTransaction(pool, orgId, async (client) => {
        await lockOpenOrder(client, orgId, orderId);
        const item = await client.query(
          "select * from restaurant_order_items where organization_id=$1 and order_id=$2 and id=$3 for update",
          [orgId, orderId, itemId]);
        if (!item.rowCount) throw operationError("ORDER_ITEM_NOT_FOUND", "Order item not found.");
        const before = item.rows[0];
        const quantity = body.quantity === undefined
          ? Number(before.quantity)
          : validateEditableQuantity(before, body.quantity);
        const note = body.note === undefined ? before.note : body.note;
        const result = await client.query(
          "update restaurant_order_items set quantity=$4,note=$5,version=version+1,updated_at=now() " +
          "where organization_id=$1 and order_id=$2 and id=$3 returning *",
          [orgId, orderId, itemId, quantity, note || null]);
        await client.query(
          "update restaurant_orders set version=version+1,updated_at=now() where organization_id=$1 and id=$2",
          [orgId, orderId]);
        await audit(client, req, "update", "restaurant_order_item", itemId, before, result.rows[0]);
        return result.rows[0];
      });
    },

    async removeItem({ orgId, orderId, itemId, req }) {
      return inTransaction(pool, orgId, async (client) => {
        await lockOpenOrder(client, orgId, orderId);
        const item = await client.query(
          "select * from restaurant_order_items where organization_id=$1 and order_id=$2 and id=$3 for update",
          [orgId, orderId, itemId]);
        if (!item.rowCount) throw operationError("ORDER_ITEM_NOT_FOUND", "Order item not found.");
        assertItemRemovable(item.rows[0]);
        await client.query(
          "delete from restaurant_order_items where organization_id=$1 and order_id=$2 and id=$3",
          [orgId, orderId, itemId]);
        await client.query(
          "update restaurant_orders set version=version+1,updated_at=now() where organization_id=$1 and id=$2",
          [orgId, orderId]);
        await audit(client, req, "delete", "restaurant_order_item", itemId, item.rows[0], null);
        return { ok: true };
      });
    },

    async sendKot({ orgId, userId, orderId, body, req }) {
      return inTransaction(pool, orgId, async (client) => {
        const prior = await client.query(
          "select * from restaurant_kots where organization_id=$1 and idempotency_key=$2",
          [orgId, body.idempotency_key]);
        if (prior.rowCount) {
          if (prior.rows[0].order_id !== orderId) throw operationError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for another order.");
          return { kot: prior.rows[0], idempotent: true };
        }
        const order = await lockOpenOrder(client, orgId, orderId);
        const table = order.table_id
          ? (await client.query(
              "select table_number,area from restaurant_tables where organization_id=$1 and id=$2",
              [orgId, order.table_id])).rows[0]
          : { table_number: order.order_type === "delivery" ? "Delivery" : "Takeaway", area: order.order_type };
        const items = await client.query(
          "select * from restaurant_order_items where organization_id=$1 and order_id=$2 " +
          "and quantity>sent_quantity order by created_at,id for update",
          [orgId, orderId]);
        const unsent = items.rows.map((item) => ({ ...item, quantity: unsentQuantity(item) }))
          .filter((item) => item.quantity > 0);
        if (!unsent.length) throw operationError("NO_UNSENT_ITEMS", "There are no unsent item quantities to send to the kitchen.");
        const next = Number((await client.query(
          "select coalesce(max(kot_number),0)+1 next_number from restaurant_kots where organization_id=$1 and order_id=$2",
          [orgId, orderId])).rows[0].next_number);
        const snapshot = buildKotSnapshot({ kotNumber: next, order, table, items: unsent });
        for (const item of unsent) {
          await client.query(
            "update restaurant_order_items set sent_quantity=sent_quantity+$4,version=version+1,updated_at=now() " +
            "where organization_id=$1 and order_id=$2 and id=$3",
            [orgId, orderId, item.id, item.quantity]);
        }
        const kot = (await client.query(
          "insert into restaurant_kots(organization_id,order_id,table_id,kot_number,kot_type,snapshot,idempotency_key,created_by) " +
          "values($1,$2,$3,$4,'items',$5::jsonb,$6,$7) returning *",
          [orgId, orderId, order.table_id, next, JSON.stringify(snapshot), body.idempotency_key, userId])).rows[0];
        await client.query(
          "update restaurant_orders set version=version+1,updated_at=now() where organization_id=$1 and id=$2",
          [orgId, orderId]);
        await audit(client, req, "create", "restaurant_kot", kot.id, null, kot);
        return { kot, idempotent: false };
      });
    },

    async cancelSentItem({ orgId, userId, orderId, itemId, body, req }) {
      return inTransaction(pool, orgId, async (client) => {
        const prior = await client.query(
          "select * from restaurant_kots where organization_id=$1 and idempotency_key=$2",
          [orgId, body.idempotency_key]);
        if (prior.rowCount) {
          if (prior.rows[0].order_id !== orderId ||
              !Array.isArray(prior.rows[0].snapshot?.items) ||
              !prior.rows[0].snapshot.items.some((entry) => entry.order_item_id === itemId)) {
            throw operationError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for a different cancellation.");
          }
          return { kot: prior.rows[0], idempotent: true };
        }
        const order = await lockOpenOrder(client, orgId, orderId);
        const table = order.table_id
          ? (await client.query(
              "select table_number,area from restaurant_tables where organization_id=$1 and id=$2",
              [orgId, order.table_id])).rows[0]
          : { table_number: order.order_type === "delivery" ? "Delivery" : "Takeaway", area: order.order_type };
        const itemResult = await client.query(
          "select * from restaurant_order_items where organization_id=$1 and order_id=$2 and id=$3 for update",
          [orgId, orderId, itemId]);
        if (!itemResult.rowCount) throw operationError("ORDER_ITEM_NOT_FOUND", "Order item not found.");
        const item = itemResult.rows[0];
        const available = Math.max(0, Number(item.sent_quantity) - Number(item.cancelled_quantity));
        const quantity = body.quantity === undefined ? available : Number(body.quantity);
        if (available <= 0 || !Number.isFinite(quantity) || quantity <= 0 || quantity > available) {
          throw operationError("CANCELLATION_QUANTITY_INVALID",
            "Cancellation quantity must not exceed the quantity already sent and not yet cancelled.",
            { cancellable_quantity: available });
        }
        const next = Number((await client.query(
          "select coalesce(max(kot_number),0)+1 next_number from restaurant_kots where organization_id=$1 and order_id=$2",
          [orgId, orderId])).rows[0].next_number);
        const snapshot = buildKotSnapshot({
          kotNumber: next,
          kotType: "cancellation",
          order,
          table,
          reason: body.reason,
          items: [{ ...item, quantity, note: [item.note, "CANCEL: " + body.reason].filter(Boolean).join(" · ") }]
        });
        await client.query(
          "update restaurant_order_items set cancelled_quantity=cancelled_quantity+$4,version=version+1,updated_at=now() " +
          "where organization_id=$1 and order_id=$2 and id=$3",
          [orgId, orderId, itemId, quantity]);
        const kot = (await client.query(
          "insert into restaurant_kots(organization_id,order_id,table_id,kot_number,kot_type,snapshot,idempotency_key,created_by) " +
          "values($1,$2,$3,$4,'cancellation',$5::jsonb,$6,$7) returning *",
          [orgId, orderId, order.table_id, next, JSON.stringify(snapshot), body.idempotency_key, userId])).rows[0];
        await client.query(
          "update restaurant_orders set version=version+1,updated_at=now() where organization_id=$1 and id=$2",
          [orgId, orderId]);
        await audit(client, req, "create", "restaurant_kot_cancellation", kot.id, null, kot);
        return { kot, idempotent: false };
      });
    },


    async billOrder({ orgId, orderId, body, req }) {
      if (typeof ensureSaleSchema === "function") {
        try {
          await ensureSaleSchema();
        } catch (error) {
          throw operationError("TAX_MIGRATION_FAILED", "Unable to prepare tax settings.");
        }
      }
      if (typeof executeSale !== "function" || !saleHelpers) {
        throw operationError("SALE_SERVICE_NOT_CONFIGURED", "Shared sale transaction is not configured.");
      }
      return inTransaction(pool, orgId, async (client) => {
        const locked = await client.query(
          "select * from restaurant_orders where organization_id=$1 and id=$2 for update",
          [orgId, orderId]
        );
        if (!locked.rowCount) throw operationError("ORDER_NOT_FOUND", "Restaurant order not found.");
        const order = locked.rows[0];

        // A request retried after a successful commit returns the same invoice.
        if (order.invoice_id) {
          const prior = await client.query(
            "select * from invoices where organization_id=$1 and id=$2",
            [orgId, order.invoice_id]
          );
          if (prior.rowCount && prior.rows[0].idempotency_key === body.idempotency_key) {
            const invoiceItems = await client.query(
              "select id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total " +
              "from invoice_items where invoice_id=$1 order by id",
              [order.invoice_id]
            );
            return { order, invoice: prior.rows[0], items: invoiceItems.rows, idempotent: true };
          }
          throw operationError("ORDER_ALREADY_BILLED",
            "This table order has already been billed. Open the invoice to collect any remaining balance.");
        }
        if (order.status !== "open") {
          throw operationError("ORDER_NOT_OPEN", "Only an open table order can be billed.");
        }
        if (Number(order.version) !== Number(body.version)) {
          throw operationError("VERSION_CONFLICT",
            "This table order has changed. Refresh the order before billing.",
            { current_version: Number(order.version) });
        }

        const itemResult = await client.query(
          "select * from restaurant_order_items where organization_id=$1 and order_id=$2 order by created_at,id for update",
          [orgId, orderId]
        );
        const unsentItems = itemResult.rows.filter((item) =>
          Number(item.quantity) > Number(item.sent_quantity)
        );
        if (unsentItems.length) {
          throw operationError("UNSENT_ITEMS_REMAIN",
            "Send KOT first. Every item quantity must be sent to the kitchen before billing.",
            { unsent_items: unsentItems.map((item) => ({
              id: item.id,
              product_name: item.product_name_snapshot,
              unsent_quantity: Math.max(0, Number(item.quantity) - Number(item.sent_quantity))
            })) });
        }
        const billableItems = itemResult.rows
          .map((item) => ({
            product_id: item.product_id,
            quantity: Number(item.quantity) - Number(item.cancelled_quantity),
            unit_price: Number(item.unit_price_snapshot),
            discount_amount: 0
          }))
          .filter((item) => item.quantity > 0);
        if (!billableItems.length) {
          throw operationError("NO_BILLABLE_ITEMS", "There are no non-cancelled items to bill.");
        }

        const usedKey = await client.query(
          "select id from invoices where organization_id=$1 and idempotency_key=$2 for update",
          [orgId, body.idempotency_key]
        );
        if (usedKey.rowCount) {
          throw operationError("IDEMPOTENCY_CONFLICT",
            "This billing idempotency key has already been used by another invoice.");
        }

        const organization = await client.query(
          "select currency_code from organizations where id=$1",
          [orgId]
        );
        if (!organization.rowCount) throw operationError("ORGANIZATION_NOT_FOUND", "Organization not found.");

        const discountType = body.discount_type || "fixed";
        const discountValue = body.discount_value ?? 0;
        const billSubtotalUnits = billableItems.reduce((sum, item) =>
          sum + decimalToUnits(item.unit_price) * decimalToUnits(item.quantity) / 10000n, 0n);
        const requestedDiscountUnits = decimalToUnits(discountValue);
        const discountUnits = discountType === "percent"
          ? (billSubtotalUnits * requestedDiscountUnits + 500000n) / 1000000n
          : requestedDiscountUnits;
        if (discountUnits > billSubtotalUnits) {
          throw operationError("DISCOUNT_EXCEEDS_SUBTOTAL",
            "The fixed discount cannot exceed the bill subtotal.");
        }
        const discountTotal = unitsToDecimal(discountUnits);
        const saleRequest = {
          store_id: order.store_id,
          customer_id: order.customer_id || null,
          currency_code: organization.rows[0].currency_code || "INR",
          discount_total: discountTotal,
          payment_method: "cash",
          payment_amount: 0,
          payment_reference: null,
          items: billableItems,
          idempotency_key: body.idempotency_key
        };
        const created = await executeSale(client, req, saleRequest, saleHelpers);
        const invoice = created.invoice;
        const recipeDeductions = await deductRestaurantRecipeMaterials(client, {
          orgId, storeId: order.store_id, billableItems,
          invoiceId: invoice.id, userId: req.user.sub, req
        });
        await client.query(
          `update invoices
             set restaurant_discount_type=$3,
                 restaurant_discount_value=$4::numeric,
                 restaurant_discount_reason=$5,
                 updated_at=now()
           where organization_id=$1 and id=$2`,
          [orgId, invoice.id, discountType, Number(discountValue).toFixed(4), body.discount_reason || null]
        );
        Object.assign(invoice, {
          restaurant_discount_type: discountType,
          restaurant_discount_value: Number(discountValue).toFixed(4),
          restaurant_discount_reason: body.discount_reason || null
        });
        // invoice_items has no durable line-number column. Validate the financial
        // multiset, then pair identical lines by stable item/line IDs for cosmetic labels.
        const invoiceLines = await client.query(
          `select id,product_id,quantity,unit_price
            from invoice_items
            where invoice_id=$1
            order by id
            for update`,
          [invoice.id]
        );
        const financialKey = (line) => [
          String(line.product_id),
          decimalToUnits(line.quantity).toString(),
          decimalToUnits(line.unit_price).toString()
        ].join(":");
        const expectedLines = new Map();
        let expectedSubtotalProductUnits = 0n;
        for (const item of itemResult.rows) {
          const quantity = Number(item.quantity) - Number(item.cancelled_quantity);
          if (quantity <= 0) continue;
          const quantityUnits = decimalToUnits(quantity);
          const priceUnits = decimalToUnits(item.unit_price_snapshot);
          expectedSubtotalProductUnits += quantityUnits * priceUnits;
          const key = financialKey({
            product_id: item.product_id,
            quantity,
            unit_price: item.unit_price_snapshot
          });
          if (!expectedLines.has(key)) expectedLines.set(key, []);
          expectedLines.get(key).push(item);
        }
        const actualLines = new Map();
        for (const line of invoiceLines.rows) {
          const key = financialKey(line);
          if (!actualLines.has(key)) actualLines.set(key, []);
          actualLines.get(key).push(line);
        }
        const matches =
          expectedLines.size === actualLines.size &&
          [...expectedLines].every(([key, items]) => actualLines.get(key)?.length === items.length);
        const expectedSubtotalUnits = (expectedSubtotalProductUnits + 5000n) / 10000n;
        if (!matches || decimalToUnits(invoice.subtotal) !== expectedSubtotalUnits) {
          throw operationError("INVOICE_OPTION_LINE_MISSING",
            "The invoice totals or lines do not match the table order items.");
        }
        for (const [key, items] of expectedLines) {
          const lines = actualLines.get(key);
          items.sort((left, right) => String(left.id).localeCompare(String(right.id)));
          lines.sort((left, right) => String(left.id).localeCompare(String(right.id)));
          for (let index = 0; index < items.length; index++) {
            const item = items[index];
            const description = orderItemDescription(item);
            if (description === item.product_name_snapshot) continue;
            await client.query(
              "update invoice_items set description=$2 where id=$1",
              [lines[index].id, description]
            );
          }
        }
        // Zero-total invoices are already fully settled by the shared sale transaction.
        const settledAtCreation = decimalToUnits(invoice.paid_total) >= decimalToUnits(invoice.grand_total);
        const updated = await client.query(
          settledAtCreation
            ? "update restaurant_orders set invoice_id=$3,billed_at=now(),status='closed',closed_at=now(),version=version+1,updated_at=now() where organization_id=$1 and id=$2 and version=$4 returning *"
            : "update restaurant_orders set invoice_id=$3,billed_at=now(),status='billed',version=version+1,updated_at=now() where organization_id=$1 and id=$2 and version=$4 returning *",
          [orgId, orderId, invoice.id, body.version]
        );
        if (!updated.rowCount) {
          throw operationError("VERSION_CONFLICT",
            "This table order changed while billing. Refresh before trying again.");
        }
        await audit(client, req, "bill", "restaurant_order", orderId, order, updated.rows[0]);
        const invoiceItems = await client.query(
          "select id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total " +
          "from invoice_items where invoice_id=$1 order by id",
          [invoice.id]
        );
        return {
          order: updated.rows[0],
          invoice,
          items: invoiceItems.rows,
          recipe_deductions: recipeDeductions,
          idempotent: Boolean(created.idempotent)
        };
      });
    },

    async recordOrderPayment({ orgId, orderId, body, req }) {
      try {
        return await inTransaction(pool, orgId, async (client) => {
        const locked = await client.query(
          "select * from restaurant_orders where organization_id=$1 and id=$2 for update",
          [orgId, orderId]
        );
        if (!locked.rowCount) throw operationError("ORDER_NOT_FOUND", "Restaurant order not found.");
        const order = locked.rows[0];
        if (!order.invoice_id) {
          throw operationError("ORDER_NOT_BILLED", "Bill this table order before recording a payment.");
        }
        const invoiceResult = await client.query(
          "select * from invoices where organization_id=$1 and id=$2 for update",
          [orgId, order.invoice_id]
        );
        if (!invoiceResult.rowCount) throw operationError("INVOICE_NOT_FOUND", "The table invoice was not found.");
        const invoice = invoiceResult.rows[0];

        const prior = await client.query(
          "select * from payments where organization_id=$1 and idempotency_key=$2 for update",
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          const payment = prior.rows[0];
          const sameRequest = payment.invoice_id === invoice.id &&
            decimalToUnits(payment.amount) === decimalToUnits(body.amount) &&
            payment.method === body.method &&
            (payment.reference || null) === (body.reference || null);
          if (!sameRequest) {
            throw operationError("IDEMPOTENCY_CONFLICT",
              "This payment idempotency key has already been used for a different payment.");
          }
          const balance = await client.query(
            "select greatest(0::numeric, i.grand_total - greatest(i.paid_total," +
            "coalesce((select sum(p.amount) from payments p where p.organization_id=$1 and p.invoice_id=$2 and p.status='paid'),0) +" +
            "coalesce((select sum(cp.amount) from customer_payments cp where cp.organization_id=$1 and cp.invoice_id=$2),0)) -" +
            "coalesce((select sum(r.total) from returns r where r.organization_id=$1 and r.invoice_id=$2 and r.status='completed'),0)) outstanding " +
            "from invoices i where i.organization_id=$1 and i.id=$2",
            [orgId, invoice.id]
          );
          return {
            payment,
            order,
            invoice,
            balance: balance.rows[0]?.outstanding ?? "0",
            idempotent: true
          };
        }

        if (order.status !== "billed") {
          throw operationError("ORDER_NOT_BILLED", "Only a billed table order can receive payments.");
        }
        if (Number(order.version) !== Number(body.version)) {
          throw operationError("VERSION_CONFLICT",
            "This table order has changed. Refresh before recording payment.",
            { current_version: Number(order.version) });
        }
        if (!["issued", "partially_paid"].includes(invoice.status)) {
          throw operationError("INVOICE_NOT_PAYABLE", "This invoice is not awaiting payment.");
        }

        const outstandingResult = await client.query(
          "select i.grand_total - greatest(i.paid_total," +
          "coalesce((select sum(p.amount) from payments p where p.organization_id=$1 and p.invoice_id=$2 and p.status='paid'),0) +" +
          "coalesce((select sum(cp.amount) from customer_payments cp where cp.organization_id=$1 and cp.invoice_id=$2),0)) -" +
          "coalesce((select sum(r.total) from returns r where r.organization_id=$1 and r.invoice_id=$2 and r.status='completed'),0) outstanding," +
          "greatest(i.paid_total,coalesce((select sum(p.amount) from payments p where p.organization_id=$1 and p.invoice_id=$2 and p.status='paid'),0)+" +
          "coalesce((select sum(cp.amount) from customer_payments cp where cp.organization_id=$1 and cp.invoice_id=$2),0)) effective_paid " +
          "from invoices i where i.organization_id=$1 and i.id=$2",
          [orgId, invoice.id]
        );
        const remaining = decimalToUnits(outstandingResult.rows[0]?.outstanding ?? "0");
        const amount = decimalToUnits(body.amount);
        if (remaining <= 0n) {
          throw operationError("INVOICE_ALREADY_PAID", "This invoice has no outstanding balance.");
        }
        if (amount > remaining) {
          throw operationError("OVERPAYMENT",
            "Payment exceeds the invoice's outstanding balance.",
            { remaining: unitsToDecimal(remaining) });
        }

        const paymentResult = await client.query(
          "insert into payments(organization_id,invoice_id,method,amount,currency_code,status,reference,created_by,idempotency_key) " +
          "values($1,$2,$3,$4,$5,'paid',$6,$7,$8) returning *",
          [orgId, invoice.id, body.method, body.amount, invoice.currency_code,
            body.reference || null, req.user.sub, body.idempotency_key]
        );
        const payment = paymentResult.rows[0];
        const effectivePaid = decimalToUnits(outstandingResult.rows[0]?.effective_paid ?? invoice.paid_total);
        const nextPaidUnits = effectivePaid + amount;
        const nextPaid = unitsToDecimal(nextPaidUnits);
        const invoiceStatus = nextPaidUnits >= decimalToUnits(invoice.grand_total)
          ? "paid" : "partially_paid";
        const invoiceUpdate = await client.query(
          "update invoices set paid_total=$3::numeric,status=$4,updated_at=now() " +
          "where organization_id=$1 and id=$2 returning *",
          [orgId, invoice.id, nextPaid, invoiceStatus]
        );
        const newOutstanding = remaining - amount;
        const isFullyPaid = newOutstanding <= 0n;
        const orderUpdate = await client.query(
          isFullyPaid
            ? "update restaurant_orders set status='closed',closed_at=now(),version=version+1,updated_at=now() " +
              "where organization_id=$1 and id=$2 and version=$3 returning *"
            : "update restaurant_orders set version=version+1,updated_at=now() " +
              "where organization_id=$1 and id=$2 and version=$3 returning *",
          [orgId, orderId, body.version]
        );
        if (!orderUpdate.rowCount) {
          throw operationError("VERSION_CONFLICT",
            "This table order changed while recording payment. Refresh and try again.");
        }
        await audit(client, req, "create", "payment", payment.id, null, payment);
        await audit(client, req, "settle", "restaurant_order", orderId, order, orderUpdate.rows[0]);
        return {
          payment,
          order: orderUpdate.rows[0],
          invoice: invoiceUpdate.rows[0],
          balance: unitsToDecimal(newOutstanding < 0n ? 0n : newOutstanding),
          idempotent: false
        };
        });
      } catch (error) {
        if (error.code === "23505") {
          throw operationError("IDEMPOTENCY_CONFLICT",
            "This payment idempotency key has already been used for another payment.");
        }
        throw error;
      }
    },


    async orderInvoice({ orgId, orderId }) {
      const result = await pool.query(
        "select i.*,coalesce(c.name,'Walk-in customer') customer_name " +
        "from restaurant_orders o join invoices i on i.organization_id=o.organization_id and i.id=o.invoice_id " +
        "left join customers c on c.organization_id=o.organization_id and c.id=o.customer_id " +
        "where o.organization_id=$1 and o.id=$2",
        [orgId, orderId]
      );
      if (!result.rowCount) throw operationError("INVOICE_NOT_FOUND", "This table order does not have an invoice.");
      const invoice = result.rows[0];
      const items = await pool.query(
        "select id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total " +
        "from invoice_items where invoice_id=$1 order by id",
        [invoice.id]
      );
      const payments = await pool.query(
        `select id,method,amount,currency_code,status,reference,created_at
           from payments
          where organization_id=$1 and invoice_id=$2 and status='paid'
          order by created_at,id`,
        [orgId, invoice.id]
      );
      const paymentBreakdown = new Map();
      for (const payment of payments.rows) {
        const method = String(payment.method || "other").toLowerCase();
        const current = paymentBreakdown.get(method) || { method, amount: 0, count: 0 };
        current.amount += Number(payment.amount || 0);
        current.count += 1;
        paymentBreakdown.set(method, current);
      }
      return {
        invoice, items: items.rows, payments: payments.rows,
        payment_breakdown: [...paymentBreakdown.values()].map(entry => ({
          ...entry, amount: entry.amount.toFixed(4)
        }))
      };
    },

    async listRawMaterials(orgId) {
      const result = await pool.query(
        `select s.id store_id from stores s
          where s.organization_id=$1 and s.is_active=true
          order by s.created_at,s.id limit 1`,
        [orgId]
      );
      if (!result.rowCount) throw operationError("STORE_NOT_FOUND", "Active store not found.");
      const storeId = result.rows[0].store_id;
      const materials = await pool.query(
        `select m.id,m.name,m.unit_code,m.low_stock_threshold,m.version,m.is_active,
          coalesce(b.quantity,0)::numeric(19,4) stock,
          coalesce(b.version,0)::int balance_version,
          coalesce(b.quantity,0)<=m.low_stock_threshold low_stock
        from restaurant_raw_materials m
        left join restaurant_raw_material_balances b
          on b.organization_id=m.organization_id and b.raw_material_id=m.id and b.store_id=$2
        where m.organization_id=$1 and m.is_active=true
        order by m.name,m.id`,
        [orgId, storeId]
      );
      return { store_id: storeId, items: materials.rows };
    },

    async createRawMaterial({ orgId, userId, body, req }) {
      const requestSnapshot = {
        name: body.name, unit_code: body.unit_code,
        low_stock_threshold: Number(body.low_stock_threshold)
      };
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select request_type,request_snapshot,response_snapshot
            from restaurant_inventory_requests where organization_id=$1 and idempotency_key=$2 for update`,
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          if (prior.rows[0].request_type !== "material_create" ||
              stableJson(prior.rows[0].request_snapshot) !== stableJson(requestSnapshot)) {
            throw operationError("IDEMPOTENCY_CONFLICT", "This inventory request key was used for a different action.");
          }
          return { material: prior.rows[0].response_snapshot, idempotent: true };
        }
        const duplicate = await client.query(
          `select id from restaurant_raw_materials
            where organization_id=$1 and lower(trim(name))=lower(trim($2)) for update`,
          [orgId, body.name]
        );
        if (duplicate.rowCount) {
          throw operationError("RAW_MATERIAL_DUPLICATE", "A raw material with that name already exists.");
        }
        const inserted = await client.query(
          `insert into restaurant_raw_materials
            (organization_id,name,unit_code,low_stock_threshold,created_by)
            values($1,$2,$3,$4,$5) returning *`,
          [orgId, body.name, body.unit_code, body.low_stock_threshold, userId]
        );
        const material = inserted.rows[0];
        const storeId = await activeStore(client, orgId);
        await client.query(
          `insert into restaurant_raw_material_balances(organization_id,store_id,raw_material_id,quantity)
            values($1,$2,$3,0) on conflict(organization_id,store_id,raw_material_id) do nothing`,
          [orgId, storeId, material.id]
        );
        await client.query(
          `insert into restaurant_inventory_requests
            (organization_id,idempotency_key,request_type,request_snapshot,response_snapshot,created_by)
            values($1,$2,'material_create',$3::jsonb,$4::jsonb,$5)`,
          [orgId, body.idempotency_key, JSON.stringify(requestSnapshot), JSON.stringify(material), userId]
        );
        await audit(client, req, "create", "restaurant_raw_material", material.id, null, material);
        return { material, idempotent: false };
      });
    },

    async stockInRawMaterial({ orgId, userId, materialId, body, req }) {
      const requestSnapshot = {
        raw_material_id: materialId, quantity: Number(body.quantity), reason: body.reason
      };
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select request_type,request_snapshot,response_snapshot
            from restaurant_inventory_requests where organization_id=$1 and idempotency_key=$2 for update`,
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          if (prior.rows[0].request_type !== "stock_in" ||
              stableJson(prior.rows[0].request_snapshot) !== stableJson(requestSnapshot)) {
            throw operationError("IDEMPOTENCY_CONFLICT", "This inventory request key was used for a different action.");
          }
          return { ...prior.rows[0].response_snapshot, idempotent: true };
        }
        const storeId = await activeStore(client, orgId);
        const material = await client.query(
          `select * from restaurant_raw_materials where organization_id=$1 and id=$2 and is_active=true for update`,
          [orgId, materialId]
        );
        if (!material.rowCount) throw operationError("RAW_MATERIAL_NOT_FOUND", "Active raw material not found.");
        const balance = await client.query(
          `select quantity from restaurant_raw_material_balances
            where organization_id=$1 and store_id=$2 and raw_material_id=$3 for update`,
          [orgId, storeId, materialId]
        );
        const previousUnits = decimalToUnits(balance.rows[0]?.quantity || "0");
        const nextUnits = previousUnits + decimalToUnits(body.quantity);
        const previous = Number(unitsToDecimal(previousUnits));
        const next = unitsToDecimal(nextUnits);
        await client.query(
          `insert into restaurant_raw_material_balances(organization_id,store_id,raw_material_id,quantity)
            values($1,$2,$3,$4)
            on conflict(organization_id,store_id,raw_material_id)
            do update set quantity=excluded.quantity,version=restaurant_raw_material_balances.version+1,updated_at=now()`,
          [orgId, storeId, materialId, next]
        );
        const movement = await client.query(
          `insert into restaurant_raw_material_movements
            (organization_id,store_id,raw_material_id,movement_type,quantity,reference_type,reason,idempotency_key,created_by)
            values($1,$2,$3,'stock_in',$4,'stock_in',$5,$6,$7) returning *`,
          [orgId, storeId, materialId, body.quantity, body.reason, body.idempotency_key, userId]
        );
        const response = { movement: movement.rows[0], quantity: next, raw_material_id: materialId };
        await client.query(
          `insert into restaurant_inventory_requests
            (organization_id,idempotency_key,request_type,request_snapshot,response_snapshot,created_by)
            values($1,$2,'stock_in',$3::jsonb,$4::jsonb,$5)`,
          [orgId, body.idempotency_key, JSON.stringify(requestSnapshot), JSON.stringify(response), userId]
        );
        await audit(client, req, "stock_in", "restaurant_raw_material", materialId,
          { quantity: previous }, { quantity: next, reason: body.reason });
        return { ...response, quantity: Number(next), idempotent: false };
      });
    },

    async listProductRecipes(orgId) {
      const result = await pool.query(
        `select p.id product_id,p.name product_name,coalesce(r.version,0)::int version,
          coalesce(jsonb_agg(jsonb_build_object(
            'raw_material_id',m.id,'raw_material_name',m.name,'unit_code',m.unit_code,
            'quantity_per_product',ri.quantity_per_product
          ) order by m.name) filter(where m.id is not null),'[]'::jsonb) items
        from products p
        left join restaurant_product_recipes r
          on r.organization_id=p.organization_id and r.product_id=p.id
        left join restaurant_product_recipe_items ri
          on ri.organization_id=r.organization_id and ri.recipe_id=r.id
        left join restaurant_raw_materials m
          on m.organization_id=ri.organization_id and m.id=ri.raw_material_id and m.is_active=true
        where p.organization_id=$1 and p.is_active=true
        group by p.id,p.name,r.version
        order by p.name,p.id`,
        [orgId]
      );
      return { items: result.rows };
    },

    async saveProductRecipe({ orgId, userId, productId, body, req }) {
      const requestSnapshot = {
        product_id: productId, version: Number(body.version),
        items: body.items.map(item => ({
          raw_material_id: item.raw_material_id,
          quantity_per_product: Number(item.quantity_per_product)
        }))
      };
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select request_type,request_snapshot,response_snapshot
            from restaurant_inventory_requests where organization_id=$1 and idempotency_key=$2 for update`,
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          if (prior.rows[0].request_type !== "recipe_save" ||
              stableJson(prior.rows[0].request_snapshot) !== stableJson(requestSnapshot)) {
            throw operationError("IDEMPOTENCY_CONFLICT", "This inventory request key was used for a different action.");
          }
          return { recipe: prior.rows[0].response_snapshot, idempotent: true };
        }
        const product = await client.query(
          `select id from products where organization_id=$1 and id=$2 and is_active=true for update`,
          [orgId, productId]
        );
        if (!product.rowCount) throw operationError("PRODUCT_NOT_FOUND", "Active menu product not found.");
        const current = await client.query(
          `select * from restaurant_product_recipes where organization_id=$1 and product_id=$2 for update`,
          [orgId, productId]
        );
        const currentVersion = current.rowCount ? Number(current.rows[0].version) : 0;
        if (currentVersion !== Number(body.version)) {
          throw operationError("VERSION_CONFLICT", "Recipe changed while you were editing. Reload before saving.",
            { current_version: currentVersion });
        }
        const ids = body.items.map(item => item.raw_material_id);
        if (ids.length) {
          const materials = await client.query(
            `select id from restaurant_raw_materials
              where organization_id=$1 and id=any($2::uuid[]) and is_active=true for update`,
            [orgId, ids]
          );
          if (materials.rowCount !== ids.length) {
            throw operationError("RAW_MATERIAL_NOT_FOUND", "One or more recipe ingredients are unavailable.");
          }
        }
        let recipeId;
        if (current.rowCount) {
          recipeId = current.rows[0].id;
          await client.query(
            `update restaurant_product_recipes
              set version=version+1,updated_by=$3,updated_at=now()
              where organization_id=$1 and product_id=$2`,
            [orgId, productId, userId]
          );
          await client.query(
            `delete from restaurant_product_recipe_items where organization_id=$1 and recipe_id=$2`,
            [orgId, recipeId]
          );
        } else {
          const created = await client.query(
            `insert into restaurant_product_recipes
              (organization_id,product_id,created_by,updated_by)
              values($1,$2,$3,$3) returning id`,
            [orgId, productId, userId]
          );
          recipeId = created.rows[0].id;
        }
        for (const item of body.items) {
          await client.query(
            `insert into restaurant_product_recipe_items
              (organization_id,recipe_id,raw_material_id,quantity_per_product)
              values($1,$2,$3,$4)`,
            [orgId, recipeId, item.raw_material_id, item.quantity_per_product]
          );
        }
        const recipe = {
          product_id: productId, version: currentVersion + 1,
          items: body.items.map(item => ({...item}))
        };
        await client.query(
          `insert into restaurant_inventory_requests
            (organization_id,idempotency_key,request_type,request_snapshot,response_snapshot,created_by)
            values($1,$2,'recipe_save',$3::jsonb,$4::jsonb,$5)`,
          [orgId, body.idempotency_key, JSON.stringify(requestSnapshot), JSON.stringify(recipe), userId]
        );
        await audit(client, req, "update", "restaurant_product_recipe", productId,
          current.rowCount ? { version: currentVersion } : null, recipe);
        return { recipe, idempotent: false };
      });
    },

    async listReservations({ orgId, filters }) {
      const values = [orgId];
      const clauses = ["r.organization_id=$1"];
      if (filters.reservation_date) {
        values.push(filters.reservation_date);
        clauses.push(`r.reservation_date=$${values.length}::date`);
      }
      if (filters.status) {
        values.push(filters.status);
        clauses.push(`r.status=$${values.length}`);
      }
      const result = await pool.query(
        `select r.id,r.store_id,r.table_id,r.customer_name,r.customer_phone,
          r.reservation_date,r.starts_at,r.ends_at,r.party_size,r.notes,r.status,r.version,
          r.created_at,t.table_number,t.area
        from restaurant_reservations r
        left join restaurant_tables t
          on t.organization_id=r.organization_id and t.id=r.table_id
        where ${clauses.join(" and ")}
          and r.store_id=(
            select s.id from stores s
            where s.organization_id=r.organization_id and s.is_active=true
            order by s.created_at,s.id limit 1
          )
        order by r.reservation_date,r.starts_at,r.created_at
        limit 300`,
        values
      );
      return { items: result.rows };
    },

    async createReservation({ orgId, userId, body, req }) {
      const requestSnapshot = {
        table_id: body.table_id || null,
        customer_name: body.customer_name,
        customer_phone: body.customer_phone,
        reservation_date: body.reservation_date,
        starts_at: body.starts_at,
        ends_at: body.ends_at,
        party_size: body.party_size,
        notes: body.notes || null
      };
      return inTransaction(pool, orgId, async client => {
        const prior = await client.query(
          `select id,request_snapshot from restaurant_reservations
            where organization_id=$1 and idempotency_key=$2 for update`,
          [orgId, body.idempotency_key]
        );
        if (prior.rowCount) {
          if (stableJson(prior.rows[0].request_snapshot) !== stableJson(requestSnapshot)) {
            throw operationError("IDEMPOTENCY_CONFLICT",
              "This reservation idempotency key was already used for a different request.");
          }
          const existing = await client.query(
            `select r.*,t.table_number from restaurant_reservations r
              left join restaurant_tables t on t.organization_id=r.organization_id and t.id=r.table_id
              where r.organization_id=$1 and r.id=$2`,
            [orgId, prior.rows[0].id]
          );
          return { reservation: existing.rows[0], idempotent: true };
        }
        const storeId = await activeStore(client, orgId);
        const localTime = await client.query(
          `select (now() at time zone coalesce(timezone,'Asia/Kolkata'))::date today,
            (now() at time zone coalesce(timezone,'Asia/Kolkata'))::time current_time
            from organizations where id=$1`,
          [orgId]
        );
        const today = String(localTime.rows[0].today).slice(0,10);
        const currentTime = String(localTime.rows[0].current_time).slice(0,8);
        if (body.reservation_date < today ||
            (body.reservation_date === today && body.starts_at <= currentTime)) {
          throw operationError("RESERVATION_IN_PAST", "Choose a future reservation date and time.");
        }
        if (body.table_id) {
          const table = await client.query(
            `select id,capacity from restaurant_tables
              where organization_id=$1 and store_id=$2 and id=$3 and is_active=true for update`,
            [orgId, storeId, body.table_id]
          );
          if (!table.rowCount) throw operationError("TABLE_NOT_FOUND", "The selected table is not active in this store.");
          if (Number(table.rows[0].capacity) < body.party_size) {
            throw operationError("TABLE_CAPACITY_EXCEEDED", "The selected table cannot accommodate this party size.");
          }
          const overlap = await client.query(
            `select id from restaurant_reservations
              where organization_id=$1 and store_id=$2 and table_id=$3
                and reservation_date=$4::date
                and status in ('confirmed','seated')
                and starts_at < $6::time and ends_at > $5::time
              limit 1 for update`,
            [orgId, storeId, body.table_id, body.reservation_date, body.starts_at, body.ends_at]
          );
          if (overlap.rowCount) throw operationError("RESERVATION_CONFLICT", "That table is already reserved during this time.");
        }
        const inserted = await client.query(
          `insert into restaurant_reservations
            (organization_id,store_id,table_id,customer_name,customer_phone,reservation_date,
             starts_at,ends_at,party_size,notes,status,idempotency_key,request_snapshot,created_by)
            values($1,$2,$3,$4,$5,$6::date,$7::time,$8::time,$9,$10,'confirmed',$11,$12::jsonb,$13)
            returning *`,
          [orgId,storeId,body.table_id || null,body.customer_name,body.customer_phone,
           body.reservation_date,body.starts_at,body.ends_at,body.party_size,body.notes || null,
           body.idempotency_key,JSON.stringify(requestSnapshot),userId]
        );
        await audit(client,req,"create","restaurant_reservation",inserted.rows[0].id,null,inserted.rows[0]);
        return { reservation: inserted.rows[0], idempotent: false };
      });
    },

    async updateReservationStatus({ orgId, reservationId, body, req }) {
      return inTransaction(pool, orgId, async client => {
        const selected = await client.query(
          `select * from restaurant_reservations
            where organization_id=$1 and id=$2 for update`,
          [orgId,reservationId]
        );
        if (!selected.rowCount) throw operationError("RESERVATION_NOT_FOUND", "Reservation not found.");
        const before = selected.rows[0];
        if (Number(before.version) !== body.version) {
          throw operationError("VERSION_CONFLICT", "This reservation changed in another session. Refresh and try again.");
        }
        const allowed = {
          confirmed: ["seated","cancelled","no_show"],
          seated: ["completed","cancelled"],
          completed: [],
          cancelled: [],
          no_show: []
        };
        if (!allowed[before.status]?.includes(body.status)) {
          throw operationError("RESERVATION_STATUS_INVALID", "That reservation status change is not allowed.");
        }
        const updated = await client.query(
          `update restaurant_reservations set status=$3,version=version+1,updated_at=now()
            where organization_id=$1 and id=$2 and version=$4 returning *`,
          [orgId,reservationId,body.status,body.version]
        );
        if (!updated.rowCount) throw operationError("VERSION_CONFLICT", "This reservation changed in another session. Refresh and try again.");
        await audit(client,req,"update","restaurant_reservation",reservationId,before,updated.rows[0]);
        return { reservation: updated.rows[0] };
      });
    },

    async listTokenDisplay(orgId) {
      const result = await pool.query(
        `select o.id,o.token_date,o.token_number,o.order_type,o.status order_status,o.created_at,
          coalesce(array_agg(distinct k.status) filter(where k.id is not null),array[]::text[]) kot_statuses
        from restaurant_orders o
        left join restaurant_kots k on k.organization_id=o.organization_id and k.order_id=o.id
        where o.organization_id=$1
          and o.store_id=(
            select s.id from stores s
            where s.organization_id=o.organization_id and s.is_active=true
            order by s.created_at,s.id limit 1
          )
          and o.token_date=(now() at time zone coalesce(
            (select timezone from organizations where id=$1),'Asia/Kolkata'
          ))::date
          and o.order_type in ('takeaway','delivery')
          and o.status<>'cancelled'
        group by o.id
        order by o.token_number asc,o.created_at asc
        limit 300`,
        [orgId]
      );
      return {
        token_date: result.rows[0]?.token_date || null,
        items: result.rows.map(row => ({
          id: row.id,
          token_date: row.token_date,
          token_number: row.token_number,
          order_type: row.order_type,
          status: buildTokenDisplayStatus({ orderStatus: row.order_status, kotStatuses: row.kot_statuses || [] }),
          created_at: row.created_at
        }))
      };
    },

    async listKitchenKots(orgId) {
      const result = await pool.query(
        `select k.id,k.organization_id,k.order_id,k.table_id,k.kot_number,k.kot_type,k.kot_type kind,
          k.status,k.snapshot,coalesce(k.snapshot->'items','[]'::jsonb) items,
          o.order_type,o.token_number,o.customer_name,o.customer_phone,
          t.table_number,t.area,k.created_at,k.preparing_at,k.ready_at,k.served_at
        from restaurant_kots k
        left join restaurant_tables t on t.organization_id=k.organization_id and t.id=k.table_id and t.is_active=true
        join restaurant_orders o on o.organization_id=k.organization_id and o.id=k.order_id
        where k.organization_id=$1
          and (k.table_id is null or t.is_active=true)
          and o.store_id=(
            select s.id from stores s
            where s.organization_id=k.organization_id and s.is_active=true
            order by s.created_at,s.id limit 1
          )
          and k.status in ('new','preparing','ready')
        order by k.created_at asc,k.kot_number asc`,
        [orgId]
      );
      return { items: result.rows };
    },

    async updateKotStatus({ orgId, kotId, status, req }) {
      return inTransaction(pool, orgId, async (client) => {
        const result = await client.query(
          `select k.*
          from restaurant_kots k
          join restaurant_orders o on o.organization_id=k.organization_id and o.id=k.order_id
          left join restaurant_tables t on t.organization_id=k.organization_id and t.id=k.table_id
          where k.organization_id=$1 and k.id=$2
            and (k.table_id is null or t.is_active=true)
            and o.store_id=(
              select s.id from stores s
              where s.organization_id=k.organization_id and s.is_active=true
              order by s.created_at,s.id limit 1
            )
          for update of k`,
          [orgId, kotId]
        );
        if (!result.rowCount) throw operationError("KOT_NOT_FOUND", "Kitchen ticket not found.");
        const kot = result.rows[0];
        if (kot.status === status) return { kot, idempotent: true };
        const allowedNext = {
          new: "preparing",
          preparing: "ready",
          ready: "served"
        };
        if (allowedNext[kot.status] !== status) {
          throw operationError(
            "KOT_STATUS_TRANSITION_INVALID",
            "Kitchen tickets must move from New to Preparing to Ready to Served."
          );
        }
        const updated = await client.query(
          `update restaurant_kots
          set status=$3,
              preparing_at=case when $3='preparing' then coalesce(preparing_at,now()) else preparing_at end,
              ready_at=case when $3='ready' then coalesce(ready_at,now()) else ready_at end,
              served_at=case when $3='served' then coalesce(served_at,now()) else served_at end,
              version=version+1
          where organization_id=$1 and id=$2
          returning *`,
          [orgId, kotId, status]
        );
        await audit(client, req, "update", "restaurant_kot", kotId, kot, updated.rows[0]);
        return { kot: updated.rows[0], idempotent: false };
      });
    },

    async printableKot({ orgId, kotId }) {
      const result = await pool.query(
        "select k.*,t.table_number,t.area,o.order_type,o.token_number,o.customer_name,o.customer_phone,o.status order_status,o.created_at order_created_at " +
        "from restaurant_kots k left join restaurant_tables t on t.organization_id=k.organization_id and t.id=k.table_id " +
        "join restaurant_orders o on o.organization_id=k.organization_id and o.id=k.order_id " +
        "where k.organization_id=$1 and k.id=$2",
        [orgId, kotId]);
      if (!result.rowCount) throw operationError("KOT_NOT_FOUND", "Kitchen ticket not found.");
      return { kot: result.rows[0] };
    }
  };
}

function sendOperationError(res, error, fail) {
  const statuses = {
    DATABASE_NOT_CONFIGURED: 503,
    ORGANIZATION_NOT_FOUND: 404,
    RESTAURANT_MODE_REQUIRED: 403,
    VALIDATION_ERROR: 400,
    TABLE_NOT_FOUND: 404,
    STORE_NOT_FOUND: 404,
    CUSTOMER_NOT_FOUND: 404,
    PRODUCT_NOT_FOUND: 404,
    INSUFFICIENT_STOCK: 409,
    RAW_MATERIAL_NOT_FOUND: 404,
    RAW_MATERIAL_DUPLICATE: 409,
    INSUFFICIENT_RAW_MATERIAL: 409,
    ORDER_NOT_FOUND: 404,
    RESERVATION_NOT_FOUND: 404,
    RESERVATION_IN_PAST: 400,
    TABLE_CAPACITY_EXCEEDED: 409,
    RESERVATION_CONFLICT: 409,
    RESERVATION_STATUS_INVALID: 409,
    ORDER_ITEM_NOT_FOUND: 404,
    KOT_NOT_FOUND: 404,
    KOT_STATUS_TRANSITION_INVALID: 409,
    SENT_ITEM_QUANTITY_LOCKED: 409,
    SENT_ITEM_CANNOT_BE_REMOVED: 409,
    TABLE_HAS_ACTIVE_ORDER: 409,
    TABLE_HAS_BILLED_ORDER: 409,
    NO_UNSENT_ITEMS: 409,
    CANCELLATION_QUANTITY_INVALID: 409,
    IDEMPOTENCY_CONFLICT: 409,
    VERSION_CONFLICT: 409,
    UNSENT_ITEMS_REMAIN: 409,
    ORDER_ALREADY_BILLED: 409,
    ORDER_NOT_OPEN: 409,
    ORDER_NOT_BILLED: 409,
    NO_BILLABLE_ITEMS: 409,
    INVOICE_ALREADY_PAID: 409,
    INVOICE_NOT_PAYABLE: 409,
    OVERPAYMENT: 409,
    INVOICE_NOT_FOUND: 404,
    SALE_SERVICE_NOT_CONFIGURED: 503,
    TAX_MIGRATION_FAILED: 503
  };
  const code = error.code || "RESTAURANT_OPERATION_FAILED";
  const message = error.message || "Restaurant operation failed.";
  if (code === "INSUFFICIENT_RAW_MATERIAL") {
    return fail(res, 409, code, message, error.details);
  }
  if (code === "INSUFFICIENT_STOCK") {
    return fail(res, 409, "INSUFFICIENT_STOCK",
      "Not enough stock for " + error.product + ".",
      { available: error.available, requested: error.requested });
  }
  if (error.code === "23505") {
    const constraint = String(error.constraint || "");
    if (constraint === "ux_restaurant_orders_active_table") {
      return fail(res, 409, "TABLE_HAS_ACTIVE_ORDER", "This table already has an open or billed order.");
    }
    if (constraint.includes("idempotency")) {
      return fail(res, 409, "IDEMPOTENCY_CONFLICT", "This idempotency key has already been used for a different request.");
    }
    if (constraint === "ux_restaurant_raw_materials_org_name") {
      return fail(res, 409, "RAW_MATERIAL_DUPLICATE", "A raw material with that name already exists.");
    }
    if (constraint.includes("table_number")) {
      return fail(res, 409, "DUPLICATE_TABLE", "A table with that number already exists in this store.");
    }
    return fail(res, 409, "RESTAURANT_CONFLICT", "The restaurant change conflicts with an existing record.");
  }
  if (error.code === "23503") {
    return fail(res, 409, "INVALID_RESTAURANT_REFERENCE", "A referenced record is not available in this organization.");
  }
  if (code === "RESTAURANT_OPERATION_FAILED") {
    console.error("Restaurant operation failed", error);
  }
  return fail(res, statuses[code] || 500, code, message, error.details);
}

export function createRestaurantRouter({ pool, auth, fail, ok, executeSale, saleHelpers, ensureSaleSchema }) {
  const router = express.Router();
  const service = createRestaurantService({ pool, executeSale, saleHelpers, ensureSaleSchema });
  router.use(auth);
  router.use((req, res, next) => {
    const requiredPermissions = req.path === "/reports"
      ? ["reports"]
      : req.path.startsWith("/inventory/")
        ? ["inventory"]
        : req.path.startsWith("/kitchen/") || req.path.startsWith("/tokens/")
          ? ["tables", "kitchen"]
          : ["tables"];
    return createRestaurantAccessMiddleware({ pool, fail, requiredPermissions })(req, res, next);
  });

  function ownerOnly(req, res, next) {
    if (req.user.role !== "owner") {
      return fail(res, 403, "FORBIDDEN", "Only the organization owner can manage restaurant tables.");
    }
    return next();
  }
  function endpoint(callback, created = false) {
    return async (req, res) => {
      if (!pool) return fail(res, 503, "DATABASE_NOT_CONFIGURED", "Database is not configured.");
      try {
        const value = await callback(req, res);
        const status = value && value.idempotent ? 200 : (created ? 201 : 200);
        return ok(res, value, status);
      } catch (error) {
        return sendOperationError(res, error, fail);
      }
    };
  }
  function parseBody(schema, req) {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      throw operationError("VALIDATION_ERROR", "Invalid restaurant request.", parsed.error.issues);
    }
    return parsed.data;
  }

  router.get("/menu-options", endpoint(req => service.listMenuOptions(req.user.orgId)));
  router.put("/menu-options/:productId", ownerOnly, endpoint((req, res) => {
    const body = parseBody(menuOptionSetSchema, req);
    return service.saveMenuOptions({
      orgId: req.user.orgId, userId: req.user.sub,
      productId: req.params.productId, body, req
    });
  }));
  router.get("/inventory/materials", endpoint(req =>
    service.listRawMaterials(req.user.orgId)));
  router.post("/inventory/materials", endpoint(req => {
    const body = parseBody(rawMaterialCreateSchema, req);
    return service.createRawMaterial({
      orgId: req.user.orgId, userId: req.user.sub, body, req
    });
  }, true));
  router.post("/inventory/materials/:materialId/stock-in", endpoint(req => {
    const body = parseBody(rawMaterialStockInSchema, req);
    return service.stockInRawMaterial({
      orgId: req.user.orgId, userId: req.user.sub,
      materialId: req.params.materialId, body, req
    }, true);
  }));
  router.get("/inventory/recipes", endpoint(req =>
    service.listProductRecipes(req.user.orgId)));
  router.put("/inventory/recipes/:productId", endpoint(req => {
    const body = parseBody(productRecipeSchema, req);
    return service.saveProductRecipe({
      orgId: req.user.orgId, userId: req.user.sub,
      productId: req.params.productId, body, req
    });
  }));
  router.get("/reports", endpoint(req => {
    const filters=parseBody(restaurantReportFiltersSchema,req.query);
    if(filters.from_date>filters.to_date)throw operationError("VALIDATION_ERROR","From date must be on or before to date.");
    return service.restaurantReports({orgId:req.user.orgId,filters});
  }));
  router.get("/orders", endpoint(req => {
    const filters=parseBody(restaurantOrderFiltersSchema,req.query);
    if(filters.from_date&&filters.to_date&&filters.from_date>filters.to_date)throw operationError("VALIDATION_ERROR","From date must be on or before to date.");
    return service.listOrders({orgId:req.user.orgId,filters});
  }));
  router.post("/orders", endpoint((req,res)=>{
    const body=parseBody(serviceOrderSchema,req);
    return service.createServiceOrder({orgId:req.user.orgId,userId:req.user.sub,body,req});
  },true));
  router.get("/tables", endpoint((req) => service.listTables(req.user.orgId)));
  router.post("/tables", ownerOnly, endpoint((req, res) => {
    const body = parseBody(tableCreateSchema, req);
    return service.createTable({ orgId: req.user.orgId, userId: req.user.sub, body, req });
  }, true));
  router.patch("/tables/:tableId", ownerOnly, endpoint((req, res) => {
    const body = parseBody(tableUpdateSchema, req);
    return service.updateTable({ orgId: req.user.orgId, tableId: req.params.tableId, body, req });
  }));
  router.delete("/tables/:tableId", ownerOnly, endpoint((req) =>
    service.archiveTable({ orgId: req.user.orgId, tableId: req.params.tableId, req })));

  router.post("/tables/:tableId/open", endpoint((req, res) => {
    const body = parseBody(openOrderSchema, req);
    return service.openTable({ orgId: req.user.orgId, userId: req.user.sub,
      tableId: req.params.tableId, body, req });
  }, true));
  router.get("/tables/:tableId/order", endpoint((req) =>
    service.currentTableOrder({ orgId: req.user.orgId, tableId: req.params.tableId })));
  router.post("/orders/:orderId/move", endpoint((req) => {
    const body=parseBody(tableMoveSchema,req);
    return service.moveOpenOrder({orgId:req.user.orgId,orderId:req.params.orderId,body,req});
  },true));
  router.post("/orders/:sourceOrderId/merge", endpoint((req) => {
    const body=parseBody(tableMergeSchema,req);
    return service.mergeOpenOrders({orgId:req.user.orgId,sourceOrderId:req.params.sourceOrderId,body,req});
  },true));
  router.get("/orders/:orderId", endpoint((req) =>
    service.getOrder({ orgId: req.user.orgId, orderId: req.params.orderId })));
  router.post("/orders/:orderId/items", endpoint((req, res) => {
    const body = parseBody(addItemSchema, req);
    return service.addItem({ orgId: req.user.orgId, userId: req.user.sub,
      orderId: req.params.orderId, body, req });
  }, true));
  router.patch("/orders/:orderId/items/:itemId", endpoint((req, res) => {
    const body = parseBody(updateItemSchema, req);
    return service.updateItem({ orgId: req.user.orgId, orderId: req.params.orderId,
      itemId: req.params.itemId, body, req });
  }));
  router.delete("/orders/:orderId/items/:itemId", endpoint((req) =>
    service.removeItem({ orgId: req.user.orgId, orderId: req.params.orderId,
      itemId: req.params.itemId, req })));
  router.post("/orders/:orderId/kots", endpoint((req, res) => {
    const body = parseBody(sendKotSchema, req);
    return service.sendKot({ orgId: req.user.orgId, userId: req.user.sub,
      orderId: req.params.orderId, body, req });
  }, true));
  router.post("/orders/:orderId/items/:itemId/cancel", endpoint((req, res) => {
    const body = parseBody(cancelItemSchema, req);
    return service.cancelSentItem({ orgId: req.user.orgId, userId: req.user.sub,
      orderId: req.params.orderId, itemId: req.params.itemId, body, req });
  }, true));
  router.post("/orders/:orderId/bill", endpoint((req) => {
    const body = parseBody(billOrderSchema, req);
    return service.billOrder({ orgId: req.user.orgId, orderId: req.params.orderId, body, req });
  }, true));
  router.post("/orders/:orderId/payments", endpoint((req) => {
    const body = parseBody(orderPaymentSchema, req);
    return service.recordOrderPayment({ orgId: req.user.orgId, orderId: req.params.orderId, body, req });
  }, true));
  router.get("/orders/:orderId/invoice", endpoint((req) =>
    service.orderInvoice({ orgId: req.user.orgId, orderId: req.params.orderId })));
  router.get("/reservations", endpoint(req => {
    const filters = parseBody(reservationFiltersSchema, req.query);
    return service.listReservations({ orgId: req.user.orgId, filters });
  }));
  router.post("/reservations", endpoint((req) => {
    const body = parseBody(reservationCreateSchema, req);
    return service.createReservation({
      orgId: req.user.orgId, userId: req.user.sub, body, req
    });
  }, true));
  router.patch("/reservations/:reservationId/status", endpoint(req => {
    const body = parseBody(reservationStatusSchema, req);
    return service.updateReservationStatus({
      orgId: req.user.orgId, reservationId: req.params.reservationId, body, req
    });
  }));
  router.get("/tokens/display", endpoint((req) =>
    service.listTokenDisplay(req.user.orgId)));
  router.get("/kitchen/kots", endpoint((req) =>
    service.listKitchenKots(req.user.orgId)));
  router.patch("/kitchen/kots/:id/status", endpoint((req) => {
    const body = parseBody(kotStatusSchema, req);
    return service.updateKotStatus({
      orgId: req.user.orgId, kotId: req.params.id, status: body.status, req
    });
  }));
  router.get("/kots/:kotId/printable", endpoint((req) =>
    service.printableKot({ orgId: req.user.orgId, kotId: req.params.kotId })));

  // Stop a malformed request body before any service method can use it.
  router.use((error, req, res, next) => {
    if (error) return fail(res, 400, "INVALID_REQUEST", "Unable to parse restaurant request.");
    return next();
  });
  return router;
}
