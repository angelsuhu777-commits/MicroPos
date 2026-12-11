
const API_URL=(import.meta.env.VITE_API_URL || (window.location.hostname==="localhost" ? "http://localhost:4000" : window.location.origin)).replace(/\/$/,"");
const ACCESS_KEY="puravi_access";
const REFRESH_KEY="puravi_refresh";

export const isApiConfigured=Boolean(API_URL);
export function getAccessToken(){return localStorage.getItem(ACCESS_KEY);}
export function getRefreshToken(){return localStorage.getItem(REFRESH_KEY);}
export function saveSession(session){if(session?.access_token)localStorage.setItem(ACCESS_KEY,session.access_token);if(session?.refresh_token)localStorage.setItem(REFRESH_KEY,session.refresh_token);}
export function clearSession(){localStorage.removeItem(ACCESS_KEY);localStorage.removeItem(REFRESH_KEY);}

async function request(path,options={},retry=true){
  if(!API_URL) throw new Error("API_NOT_CONFIGURED");
  const headers={"Content-Type":"application/json",...(options.headers||{})};
  const token=getAccessToken();if(token)headers.Authorization="Bearer "+token;
  const response=await fetch(API_URL+path,{...options,headers,credentials:"include"});
  if(response.status===401 && retry && getRefreshToken()){
    const refresh=await fetch(API_URL+"/api/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refresh_token:getRefreshToken()}),credentials:"include"});
    if(refresh.ok){const data=await refresh.json();saveSession(data.session);return request(path,options,false);}
    clearSession();
  }
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data?.error?.message || "Request failed");
  return data;
}
export const api={
  exchangeAccountToken:async(accountAccessToken)=>{
    if(!API_URL) throw new Error("API_NOT_CONFIGURED");
    const response=await fetch(API_URL+"/api/auth/sso/exchange",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({account_access_token:accountAccessToken}),
      credentials:"include"
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data?.error?.message || "Unable to connect your Puravigal account.");
    return data;
  },
  health:()=>request("/api/health"),
  signup:(body)=>request("/api/auth/signup",{method:"POST",body:JSON.stringify(body)}),
  login:(body)=>request("/api/auth/login",{method:"POST",body:JSON.stringify(body)}),
  requestPasswordReset:(email)=>request("/api/auth/password-reset/request",{method:"POST",body:JSON.stringify({email})}),
  verifyPasswordReset:(body)=>request("/api/auth/password-reset/verify",{method:"POST",body:JSON.stringify(body)}),
  logout:(body)=>request("/api/auth/logout",{method:"POST",body:JSON.stringify(body)}),
  me:()=>request("/api/me"),
  products:(q="")=>request("/api/products?q="+encodeURIComponent(q)),
  createProduct:(body)=>request("/api/products",{method:"POST",body:JSON.stringify(body)}),
  updateProduct:(id,body)=>request("/api/products/"+id,{method:"PATCH",body:JSON.stringify(body)}),
  deleteProduct:(id)=>request("/api/products/"+id,{method:"DELETE"}),
  categories:()=>request("/api/categories"),
  createCategory:(body)=>request("/api/categories",{method:"POST",body:JSON.stringify(body)}),
  customers:(q="")=>request("/api/customers?q="+encodeURIComponent(q)),
  createCustomer:(body)=>request("/api/customers",{method:"POST",body:JSON.stringify(body)}),
  customerLedger:(id)=>request("/api/customers/"+encodeURIComponent(id)+"/ledger"),
  customerPayment:(id,body)=>request("/api/customers/"+encodeURIComponent(id)+"/payments",{method:"POST",body:JSON.stringify(body)}),
  suppliers:(q="")=>request("/api/suppliers?q="+encodeURIComponent(q)),
  createSupplier:(body)=>request("/api/suppliers",{method:"POST",body:JSON.stringify(body)}),
  supplierLedger:(id)=>request("/api/suppliers/"+encodeURIComponent(id)+"/ledger"),
  supplierPayment:(id,body)=>request("/api/suppliers/"+encodeURIComponent(id)+"/payments",{method:"POST",body:JSON.stringify(body)}),
  stores:()=>request("/api/stores"),
  sales:(body)=>request("/api/sales",{method:"POST",body:JSON.stringify(body)}),
  invoices:()=>request("/api/invoices"),
  invoice:(id)=>request("/api/invoices/"+id),
  purchases:(body)=>request("/api/purchases",{method:"POST",body:JSON.stringify(body)}),
  purchaseList:()=>request("/api/purchases"),
  returns:(body)=>request("/api/returns",{method:"POST",body:JSON.stringify(body)}),
  adjustStock:(body)=>request("/api/inventory/adjust",{method:"POST",body:JSON.stringify(body)}),
  movements:()=>request("/api/inventory/movements"),
  dashboard:()=>request("/api/dashboard"),
  reports:(range)=>request("/api/reports/summary?range="+encodeURIComponent(range)),
  settings:()=>request("/api/settings"),
  businessProfile:()=>request("/api/business-profile"),
  updateSettings:(body)=>request("/api/settings",{method:"PATCH",body:JSON.stringify(body)}),
  updateBusinessMode:(businessMode)=>request("/api/business-mode",{method:"PATCH",body:JSON.stringify({business_mode:businessMode})}),
  audit:()=>request("/api/audit"),
  notifications:()=>request("/api/notifications"),
  users:()=>request("/api/users"),
  createUser:(body)=>request("/api/users",{method:"POST",body:JSON.stringify(body)}),
  updateUserRole:(id,role)=>request("/api/users/"+id+"/role",{method:"PATCH",body:JSON.stringify({role})}),
  updateUserPermissions:(id,permissions)=>request("/api/users/"+id+"/permissions",{method:"PATCH",body:JSON.stringify({permissions})}),
  importPreview:(body)=>request("/api/imports/preview",{method:"POST",body:JSON.stringify(body)}),
  importCommit:(body)=>request("/api/imports/commit",{method:"POST",body:JSON.stringify(body)}),
  imports:()=>request("/api/imports"),
  sync:(body)=>request("/api/offline/sync",{method:"POST",body:JSON.stringify(body)}),
  restaurantMenuOptions:()=>request("/api/restaurant/menu-options"),
  saveRestaurantMenuOptions:(productId,body)=>request("/api/restaurant/menu-options/"+encodeURIComponent(productId),{method:"PUT",body:JSON.stringify(body)}),
  restaurantTables:()=>request("/api/restaurant/tables"),
  createRestaurantTable:(body)=>request("/api/restaurant/tables",{method:"POST",body:JSON.stringify(body)}),
  updateRestaurantTable:(id,body)=>request("/api/restaurant/tables/"+encodeURIComponent(id),{method:"PATCH",body:JSON.stringify(body)}),
  archiveRestaurantTable:(id)=>request("/api/restaurant/tables/"+encodeURIComponent(id),{method:"DELETE"}),
  openRestaurantTable:(id,body)=>request("/api/restaurant/tables/"+encodeURIComponent(id)+"/open",{method:"POST",body:JSON.stringify(body)}),
  restaurantTableOrder:(id)=>request("/api/restaurant/tables/"+encodeURIComponent(id)+"/order"),
  moveRestaurantOrder:(id,body)=>request("/api/restaurant/orders/"+encodeURIComponent(id)+"/move",{method:"POST",body:JSON.stringify(body)}),
  mergeRestaurantOrders:(id,body)=>request("/api/restaurant/orders/"+encodeURIComponent(id)+"/merge",{method:"POST",body:JSON.stringify(body)}),
  restaurantOrder:(id)=>request("/api/restaurant/orders/"+encodeURIComponent(id)),
  restaurantOrders:filters=>{const params=new URLSearchParams(Object.entries(filters||{}).filter(([,value])=>value!==""&&value!=null));const query=params.toString();return request("/api/restaurant/orders"+(query?"?"+query:""));},
  restaurantReports:filters=>{const params=new URLSearchParams(Object.entries(filters||{}).filter(([,value])=>value!==""&&value!=null));return request("/api/restaurant/reports?"+params.toString());},
  createRestaurantOrder:body=>request("/api/restaurant/orders",{method:"POST",body:JSON.stringify(body)}),
  addRestaurantOrderItem:(id,body)=>request("/api/restaurant/orders/"+encodeURIComponent(id)+"/items",{method:"POST",body:JSON.stringify(body)}),
  updateRestaurantOrderItem:(orderId,itemId,body)=>request("/api/restaurant/orders/"+encodeURIComponent(orderId)+"/items/"+encodeURIComponent(itemId),{method:"PATCH",body:JSON.stringify(body)}),
  removeRestaurantOrderItem:(orderId,itemId)=>request("/api/restaurant/orders/"+encodeURIComponent(orderId)+"/items/"+encodeURIComponent(itemId),{method:"DELETE"}),
  sendRestaurantKot:(orderId,body)=>request("/api/restaurant/orders/"+encodeURIComponent(orderId)+"/kots",{method:"POST",body:JSON.stringify(body)}),
  cancelRestaurantOrderItem:(orderId,itemId,body)=>request("/api/restaurant/orders/"+encodeURIComponent(orderId)+"/items/"+encodeURIComponent(itemId)+"/cancel",{method:"POST",body:JSON.stringify(body)}),
  printableRestaurantKot:(id)=>request("/api/restaurant/kots/"+encodeURIComponent(id)+"/printable"),
  restaurantTokenDisplay:()=>request("/api/restaurant/tokens/display"),
  restaurantRawMaterials:()=>request("/api/restaurant/inventory/materials"),
  createRestaurantRawMaterial:body=>request("/api/restaurant/inventory/materials",{method:"POST",body:JSON.stringify(body)}),
  stockInRestaurantRawMaterial:(id,body)=>request("/api/restaurant/inventory/materials/"+encodeURIComponent(id)+"/stock-in",{method:"POST",body:JSON.stringify(body)}),
  restaurantProductRecipes:()=>request("/api/restaurant/inventory/recipes"),
  saveRestaurantProductRecipe:(id,body)=>request("/api/restaurant/inventory/recipes/"+encodeURIComponent(id),{method:"PUT",body:JSON.stringify(body)}),
  restaurantReservations:filters=>{const params=new URLSearchParams(Object.entries(filters||{}).filter(([,value])=>value!==""&&value!=null));return request("/api/restaurant/reservations"+(params.toString()?"?"+params.toString():""));},
  createRestaurantReservation:body=>request("/api/restaurant/reservations",{method:"POST",body:JSON.stringify(body)}),
  updateRestaurantReservationStatus:(id,body)=>request("/api/restaurant/reservations/"+encodeURIComponent(id)+"/status",{method:"PATCH",body:JSON.stringify(body)}),
  restaurantKitchenKots:()=>request("/api/restaurant/kitchen/kots"),
  updateRestaurantKotStatus:(id,status)=>request("/api/restaurant/kitchen/kots/"+encodeURIComponent(id)+"/status",{method:"PATCH",body:JSON.stringify({status})}),
  billRestaurantOrder:(id,body)=>request("/api/restaurant/orders/"+encodeURIComponent(id)+"/bill",{method:"POST",body:JSON.stringify(body)}),
  payRestaurantOrder:(id,body)=>request("/api/restaurant/orders/"+encodeURIComponent(id)+"/payments",{method:"POST",body:JSON.stringify(body)}),
  restaurantOrderInvoice:(id)=>request("/api/restaurant/orders/"+encodeURIComponent(id)+"/invoice"),
  createRazorpayOrder:()=>request("/api/create-order",{method:"POST",body:JSON.stringify({})}),
  verifyRazorpayPayment:(body)=>request("/api/verify-payment",{method:"POST",body:JSON.stringify(body)})
};
