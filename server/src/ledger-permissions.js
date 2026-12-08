export function hasCustomerFinancePermission(user){
 if(user&&user.role==="owner")return true;
 const permissions=user&&Array.isArray(user.permissions)?user.permissions:[];
 return permissions.includes("customers")||permissions.includes("finance");
}
