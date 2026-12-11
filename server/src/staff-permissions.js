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
