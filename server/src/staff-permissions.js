export const RESTAURANT_STAFF_PERMISSIONS = Object.freeze([
  "billing",
  "customers",
  "inventory",
  "tables",
  "kitchen",
  "reports"
]);

export function validateRestaurantStaffPermissions(value) {
  if (!Array.isArray(value)) return false;
  if (new Set(value).size !== value.length) return false;
  return value.every(permission => RESTAURANT_STAFF_PERMISSIONS.includes(permission));
}

export function normalizeRestaurantStaffPermissions(value) {
  if (!Array.isArray(value)) return [];
  return RESTAURANT_STAFF_PERMISSIONS.filter(permission => value.includes(permission));
}

export async function updateRestaurantStaffPermissions({
  client,
  orgId,
  targetUserId,
  permissions,
  writeAudit
}) {
  if (!validateRestaurantStaffPermissions(permissions)) {
    throw Object.assign(new Error("Invalid Restaurant permissions."), { code: "VALIDATION_ERROR" });
  }

  const organization = await client.query(
    `select business_mode from organizations where id=$1 for update`,
    [orgId]
  );
  if (!organization.rowCount) {
    throw Object.assign(new Error("Organization not found."), { code: "ORGANIZATION_NOT_FOUND" });
  }
  if (organization.rows[0].business_mode !== "restaurant") {
    throw Object.assign(new Error("Staff permissions can be edited only in Restaurant mode."), { code: "RESTAURANT_MODE_REQUIRED" });
  }

  const member = await client.query(
    `select role,permissions from organization_users where organization_id=$1 and user_id=$2 for update`,
    [orgId, targetUserId]
  );
  if (!member.rowCount) {
    throw Object.assign(new Error("User is not part of this organization."), { code: "NOT_FOUND" });
  }
  if (member.rows[0].role === "owner") {
    throw Object.assign(new Error("Owner access cannot be changed through staff permissions."), { code: "OWNER_PERMISSIONS_IMMUTABLE" });
  }

  const before = Array.isArray(member.rows[0].permissions) ? member.rows[0].permissions : [];
  const after = normalizeRestaurantStaffPermissions(permissions);
  await client.query(
    `update organization_users set permissions=$1::jsonb where organization_id=$2 and user_id=$3`,
    [JSON.stringify(after), orgId, targetUserId]
  );
  await writeAudit({ permissions: before }, { permissions: after });
  return { permissions: after };
}
