import express from "express";
import { z } from "zod";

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
const openOrderSchema = z.object({
  customer_id: uuid.nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200).optional()
});
const addItemSchema = z.object({
  product_id: uuid,
  quantity: positive,
  note: z.string().trim().max(500).nullable().optional(),
  idempotency_key: z.string().trim().min(8).max(200).optional()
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
      "Quantity cannot be lower than the quantity already sent or cancelled.",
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
    table_number: table.table_number,
    table_area: table.area || "Main",
    created_at: new Date().toISOString(),
    cancellation_reason: reason,
    items: items.map((item) => ({
      order_item_id: item.id,
      product_id: item.product_id,
      name: item.product_name_snapshot,
      quantity: Number(item.quantity),
      note: item.note || null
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
    "select o.*,t.table_number,t.area,t.capacity,coalesce(c.name,'Walk-in customer') customer_name " +
    "from restaurant_orders o join restaurant_tables t on t.organization_id=o.organization_id and t.id=o.table_id " +
    "left join customers c on c.organization_id=o.organization_id and c.id=o.customer_id " +
    "where o.organization_id=$1 and o.id=$2",
    [orgId, orderId]);
  if (!orderResult.rowCount) throw operationError("ORDER_NOT_FOUND", "Restaurant order not found.");
  const items = await pool.query(
    "select i.*,greatest(i.quantity-i.sent_quantity-i.cancelled_quantity,0) unsent_quantity," +
    "greatest(i.sent_quantity-i.cancelled_quantity,0) cancellable_quantity " +
    "from restaurant_order_items i where i.organization_id=$1 and i.order_id=$2 order by i.created_at,i.id",
    [orgId, orderId]);
  const kots = await pool.query(
    "select * from restaurant_kots where organization_id=$1 and order_id=$2 order by kot_number",
    [orgId, orderId]);
  return { order: orderResult.rows[0], items: items.rows, kots: kots.rows };
}

export function createRestaurantAccessMiddleware({ pool, fail }) {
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
          !(Array.isArray(req.user.permissions) && req.user.permissions.includes("tables"))) {
        return fail(res, 403, "FORBIDDEN",
          "Your account needs the Tables permission to access restaurant tables.");
      }
      return next();
    } catch (error) {
      return fail(res, 503, "RESTAURANT_MODE_CHECK_FAILED",
        "Unable to verify the organization's Restaurant mode.");
    }
  };
}

export function createRestaurantService({ pool }) {
  return {
    async listTables(orgId) {
      const result = await pool.query(
        "select t.*,o.id active_order_id,o.status active_order_status," +
        "coalesce((select count(*) from restaurant_order_items oi where oi.organization_id=t.organization_id and oi.order_id=o.id),0)::int item_count " +
        "from restaurant_tables t left join restaurant_orders o on o.organization_id=t.organization_id and o.table_id=t.id and o.status in ('open','billed') " +
        "where t.organization_id=$1 and t.is_active=true order by t.sort_order,t.table_number",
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
      return inTransaction(pool, orgId, async (client) => {
        if (body.idempotency_key) {
          const prior = await client.query(
            "select * from restaurant_order_items where organization_id=$1 and idempotency_key=$2",
            [orgId, body.idempotency_key]);
          if (prior.rowCount) {
            const row = prior.rows[0];
            if (row.order_id !== orderId || row.product_id !== body.product_id ||
                Number(row.quantity) !== Number(body.quantity) || (row.note || null) !== (body.note || null)) {
              throw operationError("IDEMPOTENCY_CONFLICT", "Idempotency key was already used for a different item.");
            }
            return { item: row, idempotent: true };
          }
        }
        await lockOpenOrder(client, orgId, orderId);
        const product = await client.query(
          "select id,name,selling_price from products where organization_id=$1 and id=$2 and is_active=true",
          [orgId, body.product_id]);
        if (!product.rowCount) throw operationError("PRODUCT_NOT_FOUND", "Active menu product not found.");
        const result = await client.query(
          "insert into restaurant_order_items(organization_id,order_id,product_id,product_name_snapshot,unit_price_snapshot,quantity,note,idempotency_key,created_by) " +
          "values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning *",
          [orgId, orderId, product.rows[0].id, product.rows[0].name,
            product.rows[0].selling_price, body.quantity, body.note || null,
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
        const table = (await client.query(
          "select table_number,area from restaurant_tables where organization_id=$1 and id=$2",
          [orgId, order.table_id])).rows[0];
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
        const table = (await client.query(
          "select table_number,area from restaurant_tables where organization_id=$1 and id=$2",
          [orgId, order.table_id])).rows[0];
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

    async printableKot({ orgId, kotId }) {
      const result = await pool.query(
        "select k.*,t.table_number,t.area,o.status order_status,o.created_at order_created_at " +
        "from restaurant_kots k join restaurant_tables t on t.organization_id=k.organization_id and t.id=k.table_id " +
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
    ORDER_NOT_FOUND: 404,
    ORDER_ITEM_NOT_FOUND: 404,
    KOT_NOT_FOUND: 404,
    SENT_ITEM_QUANTITY_LOCKED: 409,
    SENT_ITEM_CANNOT_BE_REMOVED: 409,
    TABLE_HAS_ACTIVE_ORDER: 409,
    TABLE_HAS_BILLED_ORDER: 409,
    ORDER_NOT_OPEN: 409,
    NO_UNSENT_ITEMS: 409,
    CANCELLATION_QUANTITY_INVALID: 409,
    IDEMPOTENCY_CONFLICT: 409
  };
  const code = error.code || "RESTAURANT_OPERATION_FAILED";
  const message = error.message || "Restaurant operation failed.";
  if (error.code === "23505") {
    const constraint = String(error.constraint || "");
    if (constraint === "ux_restaurant_orders_active_table") {
      return fail(res, 409, "TABLE_HAS_ACTIVE_ORDER", "This table already has an open or billed order.");
    }
    if (constraint.includes("idempotency")) {
      return fail(res, 409, "IDEMPOTENCY_CONFLICT", "This idempotency key has already been used for a different request.");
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

export function createRestaurantRouter({ pool, auth, fail, ok }) {
  const router = express.Router();
  const service = createRestaurantService({ pool });
  router.use(auth);
  router.use(createRestaurantAccessMiddleware({ pool, fail }));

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
  router.get("/kots/:kotId/printable", endpoint((req) =>
    service.printableKot({ orgId: req.user.orgId, kotId: req.params.kotId })));

  // Stop a malformed request body before any service method can use it.
  router.use((error, req, res, next) => {
    if (error) return fail(res, 400, "INVALID_REQUEST", "Unable to parse restaurant request.");
    return next();
  });
  return router;
}
