export const ALLOWED_BUSINESS_MODES = Object.freeze(["retail", "restaurant"]);
export const DEFAULT_BUSINESS_MODE = "retail";

export const BUSINESS_MODE_MODULES = Object.freeze({
  retail: Object.freeze([
    "dashboard",
    "billing",
    "products",
    "inventory",
    "purchases",
    "customers",
    "suppliers",
    "reports",
    "returns",
    "settings"
  ]),
  restaurant: Object.freeze([
    "dashboard",
    "billing",
    "products",
    "inventory",
    "purchases",
    "customers",
    "suppliers",
    "reports",
    "returns",
    "settings",
    "tables",
    "orders",
    "kitchen",
    "token-display",
    "reservations",
    "restaurant-inventory",
    "menu",
    "restaurant-reports"
  ])
});

export function normalizeBusinessMode(value) {
  return ALLOWED_BUSINESS_MODES.includes(value) ? value : DEFAULT_BUSINESS_MODE;
}

export function getVisibleModules({ businessMode, modules, role, permissions }) {
  const modeModules = new Set(BUSINESS_MODE_MODULES[normalizeBusinessMode(businessMode)]);
  const permittedModules = new Set(
    role === "owner"
      ? modules.map((module) => module.id)
      : Array.isArray(permissions)
        ? permissions
        : []
  );

  return modules.filter((module) => {
    if (!modeModules.has(module.id)) return false;
    if (permittedModules.has(module.id)) return true;
    if (role === "owner" || !Array.isArray(permissions)) return false;
    if (module.id === "kitchen") {
      return permissions.includes("tables") || permissions.includes("kitchen");
    }
    if (module.id === "token-display") {
      return permissions.includes("kitchen");
    }
    if (module.id === "reservations") {
      return permissions.includes("tables");
    }
    if (module.id === "restaurant-inventory") {
      return permissions.includes("inventory");
    }
    return module.id === "restaurant-reports" && permissions.includes("reports");
  });
}
