export const ALLOWED_BUSINESS_MODES = Object.freeze(["retail", "restaurant"]);
export const DEFAULT_BUSINESS_MODE = "retail";

export function isAllowedBusinessMode(value) {
  return typeof value === "string" && ALLOWED_BUSINESS_MODES.includes(value);
}

export function normalizeBusinessMode(value) {
  return isAllowedBusinessMode(value) ? value : DEFAULT_BUSINESS_MODE;
}

export function canChangeBusinessMode(user) {
  return user?.role === "owner";
}

export function validateBusinessModePayload(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body);
  return keys.length === 1 &&
    keys[0] === "business_mode" &&
    isAllowedBusinessMode(body.business_mode);
}

export async function updateOrganizationBusinessMode({
  pool,
  orgId,
  userId,
  businessMode,
  ipAddress = null,
  userAgent = null
}) {
  if (!pool || typeof pool.connect !== "function") {
    throw Object.assign(new Error("Database is not configured"), {
      code: "DATABASE_NOT_CONFIGURED"
    });
  }
  if (!isAllowedBusinessMode(businessMode)) {
    throw Object.assign(new Error("Invalid business mode"), {
      code: "VALIDATION_ERROR"
    });
  }
  if (!orgId || !userId) {
    throw Object.assign(new Error("Authenticated organization and user are required"), {
      code: "AUTH_CONTEXT_REQUIRED"
    });
  }

  const client = await pool.connect();
  let transactionStarted = false;

  try {
    await client.query("BEGIN");
    transactionStarted = true;

    const organization = await client.query(
      "SELECT business_mode FROM organizations WHERE id = $1 FOR UPDATE",
      [orgId]
    );
    if (!organization.rowCount) {
      throw Object.assign(new Error("Organization not found"), {
        code: "ORGANIZATION_NOT_FOUND"
      });
    }

    const previousMode = normalizeBusinessMode(organization.rows[0].business_mode);
    if (previousMode === "restaurant" && businessMode === "retail") {
      const activeOrders = await client.query(
        "select count(*)::int active_count from restaurant_orders where organization_id=$1 and status in ('open','billed')",
        [orgId]
      );
      const activeCount = Number(activeOrders.rows[0]?.active_count || 0);
      if (activeCount > 0) {
        throw Object.assign(
          new Error("Cannot switch to Retail while restaurant orders are open or billed. Complete billing and close every table session first."),
          { code: "RESTAURANT_ORDERS_ACTIVE", details: { active_orders: activeCount } }
        );
      }
    }
    await client.query(
      "UPDATE organizations SET business_mode = $2, updated_at = now() WHERE id = $1",
      [orgId, businessMode]
    );
    await client.query(
      "INSERT INTO audit_logs (organization_id, user_id, action, entity_type, entity_id, before_data, after_data, ip_address, user_agent) VALUES ($1, $2, 'update', 'business_mode', $3, $4::jsonb, $5::jsonb, $6, $7)",
      [
        orgId,
        userId,
        orgId,
        JSON.stringify({ business_mode: previousMode }),
        JSON.stringify({ business_mode: businessMode }),
        ipAddress,
        userAgent
      ]
    );

    await client.query("COMMIT");
    transactionStarted = false;
    return businessMode;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch {
        // Preserve the original operation error.
      }
    }
    throw error;
  } finally {
    client.release();
  }
}
