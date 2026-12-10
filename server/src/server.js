
import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import Razorpay from "razorpay";
import pg from "pg";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { calculateLedger, decimalToUnits, normalizePositiveAmount, unitsToDecimal } from "./ledger.js";
import { recordSupplierPayment, samePaymentRequest } from "./supplier-payment.js";
import { recordCustomerPayment, sameCustomerPaymentRequest } from "./customer-payment.js";
import { hasCustomerFinancePermission } from "./ledger-permissions.js";
import { normalizeBusinessMode, canChangeBusinessMode, validateBusinessModePayload, updateOrganizationBusinessMode } from "./business-mode.js";
import { createRestaurantRouter } from "./restaurant.js";

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIST = path.resolve(__dirname, "../../dist");
const app = express();
const pool = process.env.DATABASE_URL ? new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: false } : undefined,
  max: Number(process.env.DB_POOL_MAX || 10)
}) : null;

const JWT_SECRET = process.env.JWT_SECRET || "development-only-change-me";
if(process.env.NODE_ENV==="production" && JWT_SECRET==="development-only-change-me") throw new Error("JWT_SECRET must be configured in production");
if(process.env.NODE_ENV==="production" && !process.env.CORS_ORIGIN) throw new Error("CORS_ORIGIN must be configured in production");
const ACCESS_TTL = "15m";
const REFRESH_DAYS = 30;
const AUTH_COOKIE_DOMAIN = process.env.AUTH_COOKIE_DOMAIN || ".puravigal.com";
const AUTH_COOKIE_BASE = { httpOnly:true, secure:process.env.NODE_ENV==="production", sameSite:"lax", path:"/" };
function setAuthCookies(res,session){
  const domain=process.env.NODE_ENV==="production"?AUTH_COOKIE_DOMAIN:undefined;
  const base={...AUTH_COOKIE_BASE,...(domain?{domain}: {})};
  res.cookie("puravi_access",session.access_token,{...base,maxAge:15*60*1000});
  res.cookie("puravi_refresh",session.refresh_token,{...base,maxAge:REFRESH_DAYS*86400000});
}
function clearAuthCookies(res){
  const domain=process.env.NODE_ENV==="production"?AUTH_COOKIE_DOMAIN:undefined;
  const base={...AUTH_COOKIE_BASE,...(domain?{domain}: {})};
  res.clearCookie("puravi_access",base);
  res.clearCookie("puravi_refresh",base);
}
function cookieValue(req,name){
  const header=req.headers.cookie||"";
  for(const part of header.split(";")){
    const index=part.indexOf("=");
    if(index<0)continue;
    if(part.slice(0,index).trim()===name)return decodeURIComponent(part.slice(index+1).trim());
  }
  return null;
}
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false });
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, standardHeaders: true, legacyHeaders: false });

app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({contentSecurityPolicy:{directives:{scriptSrc:["'self'","https://checkout.razorpay.com","https://cdn.razorpay.com"],frameSrc:["'self'","https://checkout.razorpay.com","https://api.razorpay.com"],connectSrc:["'self'","https://api.razorpay.com","https://lumberjack.razorpay.com"]}}}));
const configuredCorsOrigins=(process.env.CORS_ORIGIN||"").split(",").map(function(x){return x.trim();}).filter(Boolean);
const sharedLoginOrigins=["https://puravigal.com","https://www.puravigal.com","https://accounts.puravigal.com","https://puravigal-accounts.onrender.com"];
app.use(cors({
  origin:function(origin,callback){
    if(!origin || configuredCorsOrigins.includes(origin) || sharedLoginOrigins.includes(origin))return callback(null,true);
    return callback(null,false);
  },
  credentials:true
}));
app.use(express.json({ limit: "2mb" }));
app.use("/api", apiLimiter);
app.use(function(req,res,next){ res.setHeader("X-API-Version","1"); next(); });

const ok = function(res,data,status){ return res.status(status || 200).json(data); };
const fail = function(res,status,code,message,details){ return res.status(status).json({ error:{code:code,message:message,details:details || undefined} }); };
const uuid = z.string().uuid();
const money = z.coerce.number().finite().nonnegative();
const positive = z.coerce.number().finite().positive();

function accessToken(user, orgId, role, sessionId){
  return jwt.sign({ sub:user.id, email:user.email, orgId:orgId, role:role, sid:sessionId, authProvider:"puravigal-accounts" }, JWT_SECRET, { expiresIn:ACCESS_TTL, issuer:"puravigal-pos" });
}
function hashToken(value){ return crypto.createHash("sha256").update(value).digest("hex"); }
function newRefreshToken(){ return crypto.randomBytes(48).toString("base64url"); }
function newPasswordResetOtp(){ return String(crypto.randomInt(100000,1000000)); }
async function sendPasswordResetOtpEmail(to,otp){
  const apiKey=process.env.RESEND_API_KEY;
  const from=process.env.RESEND_FROM_EMAIL || process.env.ZOHO_SMTP_FROM || process.env.ZOHO_SMTP_USER;
  if(!apiKey || !from) throw Object.assign(new Error("Resend email API is not configured"),{code:"EMAIL_NOT_CONFIGURED"});
  const response=await fetch("https://api.resend.com/emails",{
    method:"POST",
    headers:{"Content-Type":"application/json","Authorization":"Bearer "+apiKey},
    body:JSON.stringify({
      from:"Puravigal POS <"+from+">",
      to:[to],
      subject:"Your Puravigal POS password reset OTP",
      text:"Your Puravigal POS password reset OTP is "+otp+". It expires in 10 minutes. If you did not request this, ignore this email.",
      html:"<div style=\"font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#17213b\"><h2>Puravigal POS</h2><p>Use this OTP to reset your password:</p><div style=\"font-size:32px;font-weight:800;letter-spacing:8px;padding:16px;background:#f3f6ff;border-radius:10px;text-align:center\">"+otp+"</div><p>This OTP expires in 10 minutes. If you did not request a password reset, you can safely ignore this email.</p></div>"
    }),
    signal:AbortSignal.timeout(15000)
  });
  if(!response.ok){
    const details=await response.text().catch(()=> "");
    const error=new Error("Resend email API returned HTTP "+response.status+(details?" : "+details.slice(0,500):""));
    error.code="RESEND_SEND_FAILED";
    throw error;
  }
}
async function issueSession(client,user,orgId,role){
  const refresh = newRefreshToken();
  const expires = new Date(Date.now() + REFRESH_DAYS * 86400000);
  const created=await client.query("insert into sessions(user_id,token_hash,expires_at) values($1,$2,$3) returning id",[user.id,hashToken(refresh),expires]);
  const sessionId=created.rows[0].id;
  return { access_token:accessToken(user,orgId,role,sessionId), refresh_token:refresh, expires_at:expires.toISOString() };
}
async function auth(req,res,next){
  const header=req.headers.authorization||"";
  const token=header.startsWith("Bearer ")?header.slice(7):cookieValue(req,"puravi_access");
  if(!token)return fail(res,401,"AUTH_REQUIRED","Authentication required.");
  try {
    const claims=jwt.verify(token,JWT_SECRET,{issuer:"puravigal-pos"});
    if(claims.authProvider!=="puravigal-accounts")return fail(res,401,"CENTRAL_AUTH_REQUIRED","Please sign in through Puravigal Accounts.");
    if(!pool)return fail(res,503,"DATABASE_NOT_CONFIGURED","Database is not configured.");
    if(!claims.sid)return fail(res,401,"SESSION_REVOKED","Please sign in again to continue.");
    const activeSession=await pool.query("select 1 from sessions where id=$1 and user_id=$2 and revoked_at is null and expires_at>now()",[claims.sid,claims.sub]);
    if(!activeSession.rowCount)return fail(res,401,"SESSION_REVOKED","This session has been signed out. Please sign in again.");
    await ensureTeamPermissionsColumn();
    const membership=await pool.query("select ou.role,ou.permissions from organization_users ou join users u on u.id=ou.user_id where ou.organization_id=$1 and ou.user_id=$2 and u.is_active=true",[claims.orgId,claims.sub]);
    if(!membership.rowCount)return fail(res,401,"SESSION_REVOKED","This account no longer has access to the business.");
    req.user={...claims,role:membership.rows[0].role,permissions:Array.isArray(membership.rows[0].permissions)?membership.rows[0].permissions:["billing","customers","inventory"]};
    return next();
  }catch(e){ return fail(res,401,"SESSION_EXPIRED","Session is invalid or expired."); }
}
function roles(){
  const allowed = Array.prototype.slice.call(arguments);
  return function(req,res,next){
    if(req.user.role === "owner" || allowed.includes(req.user.role)) return next();
    const permissions=req.user.permissions||[];
    if(allowed.includes("cashier")&&permissions.includes("billing"))return next();
    if(allowed.includes("inventory")&&permissions.includes("inventory"))return next();
    return fail(res,403,"FORBIDDEN","You do not have permission for this action.");
  };
}
function customerFinancePermission(req,res,next){
  if(hasCustomerFinancePermission(req.user))return next();
  return fail(res,403,"FORBIDDEN","You need the customers or finance permission to access customer financial records.");
}
let teamPermissionsReady;
function ensureTeamPermissionsColumn(){
  if(!pool)return Promise.reject(Object.assign(new Error("Database not configured"),{code:"DATABASE_NOT_CONFIGURED"}));
  if(!teamPermissionsReady)teamPermissionsReady=pool.query("alter table organization_users add column if not exists permissions jsonb not null default '[\"billing\",\"customers\",\"inventory\"]'::jsonb").catch(function(e){teamPermissionsReady=null;throw e;});
  return teamPermissionsReady;
}
let accountsUserIdReady;
function ensureAccountsUserIdColumn(){
  if(!pool)return Promise.reject(Object.assign(new Error("Database not configured"),{code:"DATABASE_NOT_CONFIGURED"}));
  if(!accountsUserIdReady)accountsUserIdReady=pool.query("alter table users add column if not exists accounts_user_id uuid").then(function(){
    return pool.query("create unique index if not exists users_accounts_user_id_unique on users(accounts_user_id) where accounts_user_id is not null");
  }).catch(function(e){accountsUserIdReady=null;throw e;});
  return accountsUserIdReady;
}
let gstColumnReady;
function ensureGstColumn(){
  if(!pool)return Promise.reject(Object.assign(new Error("Database not configured"),{code:"DATABASE_NOT_CONFIGURED"}));
  if(!gstColumnReady)gstColumnReady=pool.query("alter table organizations add column if not exists gst_enabled boolean not null default false").catch(function(e){gstColumnReady=null;throw e;});
  return gstColumnReady;
}
async function audit(client,req,action,entityType,entityId,beforeData,afterData){
  await client.query(
    "insert into audit_logs(organization_id,user_id,action,entity_type,entity_id,before_data,after_data,ip_address,user_agent) values($1,$2,$3,$4,$5,$6,$7,$8,$9)",
    [req.user && req.user.orgId,req.user && req.user.sub,action,entityType,entityId || null,beforeData ? JSON.stringify(beforeData) : null,afterData ? JSON.stringify(afterData) : null,req.ip,req.get("user-agent") || null]
  );
}
async function storeFor(client,orgId,storeId){
  if(storeId){
    const r=await client.query("select id from stores where id=$1 and organization_id=$2 and is_active=true",[storeId,orgId]);
    if(!r.rowCount) throw Object.assign(new Error("Store not found"),{code:"STORE_NOT_FOUND"});
    return r.rows[0].id;
  }
  const r=await client.query("select id from stores where organization_id=$1 and is_active=true order by created_at limit 1",[orgId]);
  if(!r.rowCount) throw Object.assign(new Error("Store not found"),{code:"STORE_NOT_FOUND"});
  return r.rows[0].id;
}
async function runTx(fn){
  if(!pool) throw Object.assign(new Error("Database not configured"),{code:"DATABASE_NOT_CONFIGURED"});
  const client=await pool.connect();
  try { await client.query("begin"); const value=await fn(client); await client.query("commit"); return value; }
  catch(e){ try{await client.query("rollback");}catch(_){} throw e; }
  finally{client.release();}
}
function requireDb(res){
  if(!pool){ fail(res,503,"DATABASE_NOT_CONFIGURED","Database is not configured."); return false; }
  return true;
}

app.use("/api/restaurant", createRestaurantRouter({ pool, auth, fail, ok }));

const signupSchema=z.object({
  email:z.string().email().max(320),
  password:z.string().min(8).max(128),
  display_name:z.string().trim().min(1).max(120),
  business_name:z.string().trim().min(1).max(200),
  phone:z.string().trim().max(40).optional().default(""),
  country_code:z.string().regex(/^[A-Za-z]{2}$/).default("IN").transform(function(x){return x.toUpperCase();}),
  currency_code:z.string().regex(/^[A-Za-z]{3}$/).default("INR").transform(function(x){return x.toUpperCase();}),
  timezone:z.string().min(1).max(80).default("Asia/Kolkata"),
  locale:z.string().min(2).max(20).default("en-IN")
});
const productSchema=z.object({
  name:z.string().trim().min(1).max(200),
  sku:z.string().trim().max(80).optional().nullable(),
  barcode:z.string().trim().max(80).optional().nullable(),
  description:z.string().max(5000).optional().nullable(),
  selling_price:money,
  purchase_price:money.default(0),
  min_stock:z.coerce.number().finite().nonnegative().default(0),
  tax_profile_id:uuid.optional().nullable(),
  tax_rate:z.coerce.number().finite().min(0).max(100).optional(),
  category_id:uuid.optional().nullable(),
  hsn_sac:z.string().max(32).optional().nullable(),
  currency_code:z.string().regex(/^[A-Za-z]{3}$/).default("INR").transform(function(x){return x.toUpperCase();})
});
const personSchema=z.object({
  name:z.string().trim().min(1).max(200),
  phone:z.string().trim().max(40).optional().nullable(),
  email:z.string().email().max(320).optional().nullable(),
  tax_id:z.string().trim().max(80).optional().nullable(),
  notes:z.string().max(2000).optional().nullable()
});
const saleSchema=z.object({
  store_id:uuid.optional(),
  customer_id:uuid.optional().nullable(),
  currency_code:z.string().regex(/^[A-Za-z]{3}$/).default("INR").transform(function(x){return x.toUpperCase();}),
  discount_total:z.coerce.number().finite().nonnegative().default(0),
  payment_method:z.enum(["cash","upi","card","bank","other"]).default("cash"),
  payment_amount:money.optional(),
  payment_reference:z.string().max(200).optional().nullable(),
  items:z.array(z.object({
    product_id:uuid,
    quantity:positive,
    unit_price:money.optional(),
    discount_amount:z.coerce.number().finite().nonnegative().default(0)
  })).min(1).max(500),
  idempotency_key:z.string().min(8).max(200).optional()
});
const purchaseSchema=z.object({
  store_id:uuid.optional(),
  supplier_id:uuid.optional().nullable(),
  currency_code:z.string().regex(/^[A-Za-z]{3}$/).default("INR").transform(function(x){return x.toUpperCase();}),
  payment_method:z.enum(["cash","upi","card","bank","other"]).default("cash"),
  payment_amount:money.optional(),
  items:z.array(z.object({product_id:uuid,quantity:positive,unit_cost:money,tax_rate:z.coerce.number().finite().nonnegative().default(0)})).min(1).max(500),
  idempotency_key:z.string().min(8).max(200).optional()
});
const supplierPaymentAmount=z.union([
  z.string().regex(/^\d{1,15}(?:\.\d{1,4})?$/).refine(function(value){return /[1-9]/.test(value);}),
  z.number().finite().positive().refine(function(value){return Number.isSafeInteger(value*10000);})
]).transform(normalizePositiveAmount);
const supplierPaymentSchema=z.object({
  purchase_id:uuid.optional().nullable(),
  amount:supplierPaymentAmount,
  payment_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(function(value){
    const date=new Date(value+"T00:00:00.000Z");
    return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
  }).optional(),
  method:z.enum(["cash","upi","card","bank","other"]).default("cash"),
  reference:z.string().max(200).optional().nullable(),
  idempotency_key:z.string().min(8).max(200)
});
const customerPaymentSchema=z.object({
  invoice_id:uuid.optional().nullable(),
  amount:supplierPaymentAmount,
  payment_date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(function(value){
    const date=new Date(value+"T00:00:00.000Z");
    return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value;
  }).optional(),
  method:z.enum(["cash","upi","card","bank","other"]).default("cash"),
  reference:z.string().max(200).optional().nullable(),
  idempotency_key:z.string().min(8).max(200)
});
const returnSchema=z.object({
  store_id:uuid.optional(),
  invoice_id:uuid,
  reason:z.string().max(500).optional().nullable(),
  payment_method:z.enum(["cash","upi","card","bank","other"]).default("cash"),
  items:z.array(z.object({invoice_item_id:uuid,quantity:positive})).min(1).max(500),
  idempotency_key:z.string().min(8).max(200).optional()
});
const adjustmentSchema=z.object({
  store_id:uuid.optional(),
  product_id:uuid,
  quantity:z.coerce.number().finite(),
  reason:z.string().trim().min(1).max(500),
  idempotency_key:z.string().min(8).max(200).optional()
});

app.get("/api/health",async function(req,res){
  let database="not-configured";
  if(pool){ try{await pool.query("select 1");database="ok";}catch(e){database="error";} }
  return ok(res,{ok:true,service:"puravigal-pos-api",database:database,time:new Date().toISOString()});
});

const PURAVIGAL_ACCOUNTS_API_URL=(process.env.PURAVIGAL_ACCOUNTS_API_URL||"https://puravigal-accounts-api.onrender.com").replace(/\/+$/,"");
app.post("/api/auth/sso/logout",authLimiter,async function(req,res){
  if(!requireDb(res))return;
  const accountAccessToken=req.body&&req.body.access_token;
  if(typeof accountAccessToken!=="string"||accountAccessToken.length<20||accountAccessToken.length>8192){
    return fail(res,400,"ACCOUNT_TOKEN_REQUIRED","A valid Puravigal Accounts session is required.");
  }
  try{
    const verifiedResponse=await fetch(PURAVIGAL_ACCOUNTS_API_URL+"/api/sso/verify",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({access_token:accountAccessToken}),
      signal:AbortSignal.timeout(15000)
    });
    const verified=await verifiedResponse.json().catch(function(){return {};});
    if(!verifiedResponse.ok||!verified.user||!verified.user.id){
      return fail(res,401,"INVALID_ACCOUNT_SESSION","Please sign in to Puravigal Accounts again.");
    }
    await ensureAccountsUserIdColumn();
    const user=await pool.query("select id from users where accounts_user_id=$1",[verified.user.id]);
    if(user.rowCount){
      await pool.query("update sessions set revoked_at=now() where user_id=$1 and revoked_at is null",[user.rows[0].id]);
    }
    return ok(res,{ok:true,scope:"all-product-sessions"});
  }catch(e){
    console.error("POS central sign-out bridge failed",e);
    return fail(res,503,"SIGNOUT_BRIDGE_UNAVAILABLE","Unable to revoke POS sessions right now.");
  }
});

app.post("/api/auth/sso/exchange",authLimiter,async function(req,res){
  if(!requireDb(res))return;
  const accountAccessToken=req.body&&req.body.account_access_token;
  if(typeof accountAccessToken!=="string"||accountAccessToken.length<20||accountAccessToken.length>8192){
    return fail(res,400,"ACCOUNT_TOKEN_REQUIRED","A valid Puravigal Accounts session is required.");
  }
  try{
    const verifiedResponse=await fetch(PURAVIGAL_ACCOUNTS_API_URL+"/api/sso/verify",{
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body:JSON.stringify({access_token:accountAccessToken}),
      signal:AbortSignal.timeout(15000)
    });
    const verified=await verifiedResponse.json().catch(function(){return {};});
    if(!verifiedResponse.ok||!verified.user||!verified.user.id||!verified.user.email){
      if(verifiedResponse.status>=500)return fail(res,503,"ACCOUNT_VERIFICATION_UNAVAILABLE","Puravigal Accounts could not verify your session. Please try again.");
      return fail(res,401,"INVALID_ACCOUNT_SESSION","Please sign in to Puravigal Accounts again.");
    }
    const account=verified.user;
    const email=String(account.email).trim().toLowerCase();
    const displayName=String(account.full_name||"").trim()||email.split("@")[0]||"Puravigal User";
    await ensureTeamPermissionsColumn();
    await ensureAccountsUserIdColumn();
    const result=await runTx(async function(client){
      let userResult=await client.query(
        "select id,email,display_name,phone,is_active,accounts_user_id from users where accounts_user_id=$1 or lower(email)=lower($2) order by case when accounts_user_id=$1 then 0 else 1 end limit 1",
        [account.id,email]
      );
      let user;
      if(!userResult.rowCount){
        user=(await client.query(
          "insert into users(email,display_name,is_verified,accounts_user_id) values($1,$2,true,$3) returning id,email,display_name,phone,is_active",
          [email,displayName,account.id]
        )).rows[0];
      }else{
        user=userResult.rows[0];
        if(!user.is_active)throw Object.assign(new Error("POS account is disabled"),{code:"POS_ACCOUNT_DISABLED"});
        if(user.accounts_user_id && user.accounts_user_id!==account.id)throw Object.assign(new Error("POS account is linked to another central identity"),{code:"ACCOUNT_LINK_CONFLICT"});
        user=(await client.query(
          "update users set accounts_user_id=coalesce(accounts_user_id,$1),is_verified=true,updated_at=now() where id=$2 returning id,email,display_name,phone,is_active,accounts_user_id",
          [account.id,user.id]
        )).rows[0];
      }
      if(!user.is_active)throw Object.assign(new Error("POS account is disabled"),{code:"POS_ACCOUNT_DISABLED"});
      let membership=(await client.query(
        "select ou.organization_id,ou.role,ou.permissions,o.name organization_name,o.country_code,o.currency_code,o.timezone,o.locale,o.business_mode from organization_users ou join organizations o on o.id=ou.organization_id where ou.user_id=$1 order by case when ou.role='owner' then 0 else 1 end,ou.created_at limit 1",
        [user.id]
      )).rows[0];
      if(!membership){
        const businessName=(displayName+"'s Business").slice(0,200);
        const org=(await client.query(
          "insert into organizations(name,country_code,currency_code,timezone,locale) values($1,'IN','INR','Asia/Kolkata','en-IN') returning id,name,country_code,currency_code,timezone,locale,business_mode",
          [businessName]
        )).rows[0];
        await client.query("insert into organization_users(organization_id,user_id,role,permissions) values($1,$2,'owner',$3)",[
          org.id,user.id,JSON.stringify(["billing","customers","inventory","products","purchases","suppliers","reports","returns","settings"])
        ]);
        await client.query("insert into stores(organization_id,name,code) values($1,$2,'MAIN')",[org.id,businessName]);
        await client.query("insert into business_settings(organization_id) values($1)",[org.id]);
        await client.query(
          "insert into tax_profiles(organization_id,name,country_code,rate,components,is_zero_rated,is_exempt) values($1,'Standard Tax','IN',0,$2,false,false)",
          [org.id,JSON.stringify([])]
        );
        membership={organization_id:org.id,role:"owner",permissions:["billing","customers","inventory","products","purchases","suppliers","reports","returns","settings"],organization_name:org.name,country_code:org.country_code,currency_code:org.currency_code,timezone:org.timezone,locale:org.locale,business_mode:org.business_mode};
      }
      const role=membership.role||"owner";
      const session=await issueSession(client,user,membership.organization_id,role);
      return {
        user:{id:user.id,email:user.email,display_name:user.display_name},
        organization_id:membership.organization_id,
        organization:{name:membership.organization_name,country_code:membership.country_code,currency_code:membership.currency_code,timezone:membership.timezone,locale:membership.locale,business_mode:normalizeBusinessMode(membership.business_mode)},
        role:role,
        permissions:Array.isArray(membership.permissions)?membership.permissions:["billing","customers","inventory"],
        session:session
      };
    });
    setAuthCookies(res,result.session);
    return ok(res,result);
  }catch(e){
    if(e.code==="POS_ACCOUNT_DISABLED")return fail(res,403,"POS_ACCOUNT_DISABLED","This POS account is disabled. Contact your business administrator.");
    if(e.code==="23505")return fail(res,409,"ACCOUNT_LINK_CONFLICT","This Puravigal account is already linked. Please contact support.");
    console.error("POS central account exchange failed",e);
    return fail(res,500,"SSO_EXCHANGE_FAILED","Unable to prepare your POS workspace. Please try again.");
  }
});


// Legacy local-password endpoints are intentionally disabled. Use Puravigal Accounts for identity and recovery.
["/api/auth/signup","/api/auth/login","/api/auth/password-reset/request","/api/auth/password-reset/verify"].forEach(function(route){
  app.post(route,authLimiter,function(req,res){
    return fail(res,410,"CENTRAL_AUTH_REQUIRED","Sign in and manage your password through Puravigal Accounts.");
  });
});

app.post("/api/auth/signup",authLimiter,async function(req,res){
  if(!requireDb(res)) return;
  const p=signupSchema.safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Please check the signup details.",p.error.issues);
  const d=p.data;
  try{
    await ensureTeamPermissionsColumn();
    const result=await runTx(async function(client){
      const exists=await client.query("select 1 from users where lower(email)=lower($1)",[d.email]);
      if(exists.rowCount) throw Object.assign(new Error("Email exists"),{code:"EMAIL_EXISTS"});
      const hash=await bcrypt.hash(d.password,12);
      const user=(await client.query("insert into users(email,password_hash,display_name,phone,is_verified) values(lower($1),$2,$3,$4,true) returning id,email,display_name,phone",[d.email,hash,d.display_name,d.phone||null])).rows[0];
      const org=(await client.query("insert into organizations(name,country_code,currency_code,timezone,locale) values($1,$2,$3,$4,$5) returning id,name,country_code,currency_code,timezone,locale",[d.business_name,d.country_code,d.currency_code,d.timezone,d.locale])).rows[0];
      await client.query("insert into organization_users(organization_id,user_id,role,permissions) values($1,$2,'owner',$3)",[org.id,user.id,JSON.stringify(["billing","customers","inventory","products","purchases","suppliers","reports","returns","settings"])]);
      await client.query("insert into stores(organization_id,name,code) values($1,$2,'MAIN')",[org.id,d.business_name]);
      await client.query("insert into business_settings(organization_id) values($1)",[org.id]);
      await client.query("insert into tax_profiles(organization_id,name,country_code,rate,components,is_zero_rated,is_exempt) values($1,$2,$3,$4,$5,false,false)",[org.id,d.country_code==="AE"?"UAE VAT 5%":"Standard Tax",d.country_code,d.country_code==="AE"?5:0,JSON.stringify(d.country_code==="AE"?[{code:"VAT",rate:5}]:[])]);
      const session=await issueSession(client,user,org.id,"owner");
      return {user:user,organization:org,organization_id:org.id,role:"owner",permissions:["billing","customers","inventory","products","purchases","suppliers","reports","returns","settings"],session:session};
    });
    return ok(res,result,201);
  }catch(e){
    if(e.code==="EMAIL_EXISTS") return fail(res,409,"EMAIL_EXISTS","An account with this email already exists.");
    console.error(e); return fail(res,500,"SIGNUP_FAILED","Unable to create the account.");
  }
});

app.post("/api/auth/password-reset/request",authLimiter,async function(req,res){
  if(!requireDb(res)) return;
  const p=z.object({email:z.string().email()}).safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","A valid email is required.");
  try{
    const email=p.data.email.toLowerCase();
    const q=await pool.query("select id,email,display_name from users where lower(email)=lower($1) and is_active=true limit 1",[email]);
    if(!q.rowCount) return ok(res,{ok:true,message:"If an account exists, an OTP has been sent to that email."});
    const user=q.rows[0];
    const otp=newPasswordResetOtp();
    const otpHash=hashToken(otp);
    await pool.query("update password_reset_otps set consumed_at=coalesce(consumed_at,now()) where user_id=$1 and consumed_at is null",[user.id]);
    await pool.query("insert into password_reset_otps(user_id,otp_hash,expires_at) values($1,$2,now()+interval '10 minutes')",[user.id,otpHash]);
    try{
      await sendPasswordResetOtpEmail(user.email,otp);
    }catch(emailError){
      await pool.query("update password_reset_otps set consumed_at=now() where user_id=$1 and otp_hash=$2 and consumed_at is null",[user.id,otpHash]);
      if(emailError.code==="EMAIL_NOT_CONFIGURED") return fail(res,503,"EMAIL_NOT_CONFIGURED","Password reset email service is not configured.");
      console.error("Password reset email failed",emailError);
      return fail(res,502,"EMAIL_SEND_FAILED","Unable to send the password reset email.");
    }
    return ok(res,{ok:true,message:"If an account exists, an OTP has been sent to that email."});
  }catch(e){console.error(e);return fail(res,500,"PASSWORD_RESET_REQUEST_FAILED","Unable to start password reset.");}
});

app.post("/api/auth/password-reset/verify",authLimiter,async function(req,res){
  if(!requireDb(res)) return;
  const p=z.object({email:z.string().email(),otp:z.string().regex(/^\d{6}$/),new_password:z.string().min(6).max(200)}).safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Email, 6-digit OTP and a valid new password are required.");
  try{
    const email=p.data.email.toLowerCase();
    const q=await pool.query("select id,email from users where lower(email)=lower($1) and is_active=true limit 1",[email]);
    if(!q.rowCount) return fail(res,400,"INVALID_OTP","The OTP is invalid or expired.");
    const user=q.rows[0];
    const otpQ=await pool.query("select id,otp_hash,attempts from password_reset_otps where user_id=$1 and consumed_at is null and expires_at>now() order by created_at desc limit 1",[user.id]);
    if(!otpQ.rowCount) return fail(res,400,"INVALID_OTP","The OTP is invalid or expired.");
    const reset=otpQ.rows[0];
    if(Number(reset.attempts)>=5) return fail(res,429,"OTP_ATTEMPTS_EXCEEDED","Too many incorrect OTP attempts. Request a new OTP.");
    const valid=crypto.timingSafeEqual(Buffer.from(reset.otp_hash),Buffer.from(hashToken(p.data.otp)));
    if(!valid){
      await pool.query("update password_reset_otps set attempts=attempts+1 where id=$1",[reset.id]);
      return fail(res,400,"INVALID_OTP","The OTP is invalid or expired.");
    }
    const passwordHash=await bcrypt.hash(p.data.new_password,12);
    await runTx(async function(client){
      await client.query("update users set password_hash=$1,updated_at=now() where id=$2",[passwordHash,user.id]);
      await client.query("update password_reset_otps set consumed_at=now() where id=$1",[reset.id]);
      await client.query("update sessions set revoked_at=now() where user_id=$1 and revoked_at is null",[user.id]);
    });
    return ok(res,{ok:true,message:"Password reset successfully. Please sign in with your new password."});
  }catch(e){console.error(e);return fail(res,500,"PASSWORD_RESET_FAILED","Unable to reset the password.");}
});

app.post("/api/auth/login",authLimiter,async function(req,res){
  if(!requireDb(res)) return;
  const p=z.object({email:z.string().email(),password:z.string().min(1)}).safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Email and password are required.");
  try{
    await ensureTeamPermissionsColumn();
    const q=await pool.query("select u.id,u.email,u.display_name,u.password_hash,ou.organization_id,ou.role,ou.permissions,o.name organization_name,o.country_code,o.currency_code,o.timezone,o.locale from users u join organization_users ou on ou.user_id=u.id join organizations o on o.id=ou.organization_id where lower(u.email)=lower($1) and u.is_active=true order by case when ou.role='owner' then 0 else 1 end,ou.created_at limit 1",[p.data.email]);
    if(!q.rowCount || !q.rows[0].password_hash || !(await bcrypt.compare(p.data.password,q.rows[0].password_hash))) return fail(res,401,"INVALID_CREDENTIALS","Email or password is incorrect.");
    const x=q.rows[0], user={id:x.id,email:x.email,display_name:x.display_name};
    const session=await runTx(function(client){return issueSession(client,user,x.organization_id,x.role);});
    setAuthCookies(res,session);
    return ok(res,{user:user,organization_id:x.organization_id,organization:{name:x.organization_name,country_code:x.country_code,currency_code:x.currency_code,timezone:x.timezone,locale:x.locale},role:x.role,permissions:x.permissions||["billing","customers","inventory"],session:session});
  }catch(e){console.error(e);return fail(res,500,"LOGIN_FAILED","Unable to sign in.");}
});

app.post("/api/auth/refresh",authLimiter,async function(req,res){
  if(!requireDb(res)) return;
  await ensureAccountsUserIdColumn();
  const refreshToken=(req.body&&req.body.refresh_token)||cookieValue(req,"puravi_refresh");
  const p=z.object({refresh_token:z.string().min(20)}).safeParse({refresh_token:refreshToken});
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Refresh token is required.");
  try{
    const result=await runTx(async function(client){
      const old=await client.query("select s.id,s.user_id from sessions s where s.token_hash=$1 and s.revoked_at is null and s.expires_at>now() for update",[hashToken(p.data.refresh_token)]);
      if(!old.rowCount) throw Object.assign(new Error("Invalid refresh"),{code:"INVALID_REFRESH"});
      await client.query("update sessions set revoked_at=now() where id=$1",[old.rows[0].id]);
      const q=await client.query("select u.id,u.email,u.display_name,ou.organization_id,ou.role from users u join organization_users ou on ou.user_id=u.id where u.id=$1 and u.is_active=true and u.accounts_user_id is not null order by ou.created_at limit 1",[old.rows[0].user_id]);
      if(!q.rowCount) throw Object.assign(new Error("User missing"),{code:"INVALID_REFRESH"});
      const x=q.rows[0], user={id:x.id,email:x.email,display_name:x.display_name};
      return issueSession(client,user,x.organization_id,x.role);
    });
    setAuthCookies(res,result);
    return ok(res,{session:result});
  }catch(e){return fail(res,401,"INVALID_REFRESH","Refresh session is invalid or expired.");}
});

app.post("/api/auth/logout",auth,async function(req,res){
  if(!requireDb(res)) return;
  // Puravigal common logout: revoke every active MicroPos session for this central account.
  await pool.query("update sessions set revoked_at=now() where user_id=$1 and revoked_at is null",[req.user.sub]);
  clearAuthCookies(res);
  return ok(res,{ok:true,scope:"all-product-sessions"});
});

app.get("/api/me",auth,async function(req,res){
  if(!requireDb(res)) return;
  await ensureTeamPermissionsColumn();
  const q=await pool.query("select u.id,u.email,u.display_name,ou.organization_id,ou.role,ou.permissions,o.name organization_name,o.country_code,o.currency_code,o.timezone,o.locale,o.business_mode from users u join organization_users ou on ou.user_id=u.id join organizations o on o.id=ou.organization_id where u.id=$1 and o.id=$2",[req.user.sub,req.user.orgId]);
  if(!q.rowCount) return fail(res,404,"NOT_FOUND","Account not found.");
  return ok(res,{...q.rows[0],business_mode:normalizeBusinessMode(q.rows[0].business_mode)});
});
app.get("/api/auth/status",auth,async function(req,res){
  if(!requireDb(res))return;
  const q=await pool.query("select u.id,u.email,u.display_name,ou.organization_id,ou.role,o.name organization_name from users u join organization_users ou on ou.user_id=u.id join organizations o on o.id=ou.organization_id where u.id=$1 and o.id=$2 and u.is_active=true",[req.user.sub,req.user.orgId]);
  if(!q.rowCount)return fail(res,401,"SESSION_REVOKED","Session is no longer active.");
  return ok(res,{authenticated:true,user:q.rows[0]});
});

app.get("/api/stores",auth,roles("owner","cashier"),async function(req,res){
  if(!requireDb(res)) return;
  const q=await pool.query("select id,name,code,address,is_active from stores where organization_id=$1 order by created_at",[req.user.orgId]);
  return ok(res,{items:q.rows});
});

app.get("/api/categories",auth,async function(req,res){
  if(!requireDb(res)) return;
  const q=await pool.query("select id,name,is_active from categories where organization_id=$1 order by name",[req.user.orgId]);
  return ok(res,{items:q.rows});
});

app.post("/api/categories",auth,roles("manager","inventory"),async function(req,res){
  if(!requireDb(res)) return;
  const p=z.object({name:z.string().trim().min(1).max(100)}).safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Category name is required.",p.error.issues);
  try{const q=await pool.query("insert into categories(organization_id,name) values($1,$2) returning *",[req.user.orgId,p.data.name]);return ok(res,q.rows[0],201);}
  catch(e){if(e.code==="23505")return fail(res,409,"DUPLICATE","Category already exists.");return fail(res,500,"CREATE_FAILED","Unable to create category.");}
});

async function resolveProductTaxProfile(orgId,rate){
  const org=(await pool.query("select country_code from organizations where id=$1",[orgId])).rows[0];
  const country=org?.country_code||"IN";
  const name=(country==="IN"?"GST ":"Tax ")+Number(rate)+"%";
  const components=country==="AE"?[{code:"VAT",rate:Number(rate)}]:country==="IN"?[{code:"GST",rate:Number(rate)}]:[{code:"TAX",rate:Number(rate)}];
  const result=await pool.query(
    "insert into tax_profiles(organization_id,name,country_code,tax_code,rate,components,is_zero_rated,is_exempt) values($1,$2,$3,$4,$5,$6,false,false) on conflict(organization_id,name) do update set rate=excluded.rate,components=excluded.components,country_code=excluded.country_code returning id",
    [orgId,name,country,country==="IN"?"GST":country==="AE"?"VAT":"TAX",Number(rate),JSON.stringify(components)]
  );
  return result.rows[0].id;
}
async function createEntity(req,res,table,fields,schema,allowedRoles){
  if(!requireDb(res)) return;
  const p=schema.safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Invalid data.",p.error.issues);
  if(allowedRoles && allowedRoles.length && !allowedRoles.includes(req.user.role) && req.user.role!=="owner") return fail(res,403,"FORBIDDEN","You do not have permission for this action.");
  const d=p.data;
  if(table==="products" && d.tax_rate!==undefined){
    try{d.tax_profile_id=await resolveProductTaxProfile(req.user.orgId,d.tax_rate);delete d.tax_rate;}
    catch(e){return fail(res,500,"TAX_PROFILE_FAILED","Unable to save the product tax rate.");}
  }
  if(table==="customers" && (!d.email || typeof d.email!=="string" || !d.email.trim())) return fail(res,400,"CUSTOMER_EMAIL_REQUIRED","Customer email is required.");
  if(table==="customers" && typeof d.email==="string"){
    d.email=d.email.trim().toLowerCase()||null;
    if(d.email){
      const duplicate=await pool.query("select id from customers where organization_id=$1 and lower(trim(email))=$2 limit 1",[req.user.orgId,d.email]);
      if(duplicate.rowCount) return fail(res,409,"CUSTOMER_EMAIL_EXISTS","A customer with this email already exists in your business.");
    }
  }
  const cols=Object.keys(d).filter(function(k){return fields.includes(k) && d[k] !== undefined;});
  const vals=cols.map(function(k){return d[k]});
  try{
    const q=await pool.query("insert into "+table+"(organization_id,"+cols.join(",")+") values($1,"+cols.map(function(_,i){return "$"+(i+2)}).join(",")+") returning *",[req.user.orgId].concat(vals));
    return ok(res,q.rows[0],201);
  }catch(e){if(e.code==="23505")return fail(res,409,"DUPLICATE","A record with the same unique value already exists.");return fail(res,500,"CREATE_FAILED","Unable to create record.");}
}
app.post("/api/products",auth,function(req,res){return createEntity(req,res,"products",["name","sku","barcode","description","selling_price","purchase_price","min_stock","tax_profile_id","category_id","hsn_sac","currency_code"],productSchema,["manager","inventory"]);});
app.post("/api/customers",auth,function(req,res){return createEntity(req,res,"customers",["name","phone","email","tax_id","notes"],personSchema,null);});
app.post("/api/suppliers",auth,roles("owner"),function(req,res){return createEntity(req,res,"suppliers",["name","phone","email","tax_id","notes"],personSchema,["manager","inventory"]);});

app.get("/api/products",auth,async function(req,res){
  if(!requireDb(res)) return;
  const q=String(req.query.q || "");
  const r=await pool.query("select p.*,coalesce(sb.quantity,0) stock,coalesce(c.name,'General') category_name,coalesce(tp.rate,0) tax_rate from products p left join categories c on c.id=p.category_id left join tax_profiles tp on tp.id=p.tax_profile_id left join (select product_id,sum(quantity) quantity from stock_balances where organization_id=$1 group by product_id) sb on sb.product_id=p.id where p.organization_id=$1 and p.is_active=true and ($2='' or p.name ilike '%'||$2||'%' or coalesce(p.sku,'') ilike '%'||$2||'%' or coalesce(p.barcode,'') ilike '%'||$2||'%') order by p.name limit 500",[req.user.orgId,q]);
  return ok(res,{items:r.rows});
});
app.get("/api/customers",auth,async function(req,res){
  if(!requireDb(res)) return;
  const q=String(req.query.q || "");
  const r=await pool.query("select * from customers where organization_id=$1 and ($2='' or name ilike '%'||$2||'%' or coalesce(phone,'') ilike '%'||$2||'%') order by name limit 500",[req.user.orgId,q]);
  return ok(res,{items:r.rows});
});
app.get("/api/suppliers",auth,roles("owner"),async function(req,res){
  if(!requireDb(res)) return;
  const q=String(req.query.q || "");
  const r=await pool.query("select * from suppliers where organization_id=$1 and ($2='' or name ilike '%'||$2||'%' or coalesce(phone,'') ilike '%'||$2||'%') order by name limit 500",[req.user.orgId,q]);
  return ok(res,{items:r.rows});
});

app.get("/api/customers/:id/ledger",auth,customerFinancePermission,async function(req,res){
 if(!requireDb(res))return;
 const customerId=uuid.safeParse(req.params.id);
 if(!customerId.success)return fail(res,400,"VALIDATION_ERROR","Invalid customer ID.");
 const result=await pool.query(
 "select transaction_date,sort_order,created_at,transaction_id,transaction_type,description,debit,credit,reference_type,reference_id,reference_number,method,reference from ("
 +"select c.created_at::date transaction_date,0 sort_order,c.created_at,c.id transaction_id,'opening_balance' transaction_type,'Opening balance' description,greatest(c.opening_balance,0) debit,greatest(-c.opening_balance,0) credit,'customer' reference_type,c.id reference_id,null::text reference_number,null::text method,null::text reference from customers c where c.id=$2 and c.organization_id=$1 "
 +"union all select i.created_at::date,1,i.created_at,i.id,'invoice','Invoice',i.grand_total,0::numeric,'invoice',i.id,i.invoice_number,null::text,null::text from invoices i where i.organization_id=$1 and i.customer_id=$2 and i.status in ('issued','partially_paid','paid','refunded') "
 +"union all select p.created_at::date,2,p.created_at,p.id,'payment','Payment',0::numeric,p.amount,'invoice',i.id,i.invoice_number,p.method,p.reference from payments p join invoices i on i.id=p.invoice_id and i.organization_id=p.organization_id where p.organization_id=$1 and i.customer_id=$2 and p.status='paid' and i.status in ('issued','partially_paid','paid','refunded') "
 +"union all select cp.payment_date,3,cp.created_at,cp.id,'customer_payment','Customer payment',0::numeric,cp.amount,case when i.id is null then 'customer_payment' else 'invoice' end,coalesce(i.id,cp.id),coalesce(i.invoice_number,cp.reference),cp.method,cp.reference from customer_payments cp left join invoices i on i.id=cp.invoice_id and i.organization_id=cp.organization_id and i.customer_id=cp.customer_id where cp.organization_id=$1 and cp.customer_id=$2 and (cp.invoice_id is null or i.status in ('issued','partially_paid','paid','refunded')) "
 +"union all select r.created_at::date,4,r.created_at,r.id,'sales_return','Sales return/refund',0::numeric,r.total,'return',r.id,r.return_number,null::text,r.reason from returns r join invoices i on i.id=r.invoice_id and i.organization_id=r.organization_id where r.organization_id=$1 and r.customer_id=$2 and r.status='completed' and i.status in ('issued','partially_paid','paid','refunded') "
 +"union all select rt.created_at::date,5,rt.created_at,rt.id,'refund','Refund',rt.amount,0::numeric,'return',r.id,r.return_number,rt.method,rt.reference from refund_transactions rt join returns r on r.id=rt.return_id and r.organization_id=rt.organization_id join invoices i on i.id=r.invoice_id and i.organization_id=r.organization_id where rt.organization_id=$1 and r.customer_id=$2 and r.status='completed' and rt.status='completed' and i.status in ('issued','partially_paid','paid','refunded')"
 +") ledger_entries order by transaction_date,sort_order,created_at,transaction_id",
 [req.user.orgId,req.params.id]);
 if(!result.rowCount)return fail(res,404,"NOT_FOUND","Customer not found.");
 const transactions=calculateLedger(result.rows);
 const opening=transactions.find(function(t){return t.transaction_type==="opening_balance";});
 return ok(res,{customer_id:req.params.id,opening_balance:unitsToDecimal(decimalToUnits(opening.debit)-decimalToUnits(opening.credit)),outstanding_balance:transactions[transactions.length-1].running_balance,transactions});
});

app.post("/api/customers/:id/payments",auth,customerFinancePermission,async function(req,res){
 if(!requireDb(res))return;
 const customerId=uuid.safeParse(req.params.id);
 if(!customerId.success)return fail(res,400,"VALIDATION_ERROR","Invalid customer ID.");
 const body={...(req.body||{}),idempotency_key:(req.body&&req.body.idempotency_key)||req.get("Idempotency-Key")};
 const parsed=customerPaymentSchema.safeParse(body);
 if(!parsed.success)return fail(res,400,"VALIDATION_ERROR","Invalid customer payment.",parsed.error.issues);
 const request={organization_id:req.user.orgId,customer_id:customerId.data,created_by:req.user.sub,...parsed.data};
 try{
  const result=await runTx(async function(client){const saved=await recordCustomerPayment(client,request);if(!saved.idempotent)await audit(client,req,"create","customer_payment",saved.payment.id,null,saved.payment);return saved;});
  return ok(res,result,result.idempotent?200:201);
 }catch(e){
  if(e.code==="CUSTOMER_NOT_FOUND"||e.code==="INVOICE_NOT_FOUND")return fail(res,404,e.code,e.message);
  if(e.code==="OVERPAYMENT"||e.code==="IDEMPOTENCY_CONFLICT")return fail(res,409,e.code,e.message,e.details);
  if(e.code==="23505"){
   const prior=await pool.query("select * from customer_payments where organization_id=$1 and idempotency_key=$2",[request.organization_id,request.idempotency_key]);
   if(prior.rowCount){if(!sameCustomerPaymentRequest(prior.rows[0],request))return fail(res,409,"IDEMPOTENCY_CONFLICT","Idempotency key was already used for a different payment.");return ok(res,{payment:prior.rows[0],idempotent:true},200);}
  }
  console.error(e);return fail(res,500,"CUSTOMER_PAYMENT_FAILED","Unable to record customer payment.");
 }
});

app.get("/api/suppliers/:id/ledger",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const supplierId=uuid.safeParse(req.params.id);
  if(!supplierId.success)return fail(res,400,"VALIDATION_ERROR","Invalid supplier ID.");
  const result=await pool.query(
    "select transaction_date,sort_order,created_at,transaction_id,transaction_type,description,debit,credit,reference_type,reference_id,reference_number,method,reference from ("
      +"select s.created_at::date transaction_date,0 sort_order,s.created_at,s.id transaction_id,'opening_balance' transaction_type,'Opening balance' description,"
      +"greatest(s.opening_balance,0) debit,greatest(-s.opening_balance,0) credit,'supplier' reference_type,s.id reference_id,null::text reference_number,null::text method,null::text reference "
      +"from suppliers s where s.id=$2 and s.organization_id=$1 "
      +"union all "
      +"select p.created_at::date,1,p.created_at,p.id,'purchase','Purchase',p.total,0::numeric,'purchase',p.id,p.purchase_number,null::text,null::text "
      +"from suppliers_purchases p where p.organization_id=$1 and p.supplier_id=$2 "
      +"union all "
      +"select p.created_at::date,2,p.created_at,p.id,'supplier_payment','Payment recorded with purchase',0::numeric,"
      +"greatest(p.paid_total-coalesce((select sum(sp.amount) from supplier_payments sp where sp.organization_id=p.organization_id and sp.purchase_id=p.id),0),0),"
      +"'purchase',p.id,p.purchase_number,null::text,null::text "
      +"from suppliers_purchases p where p.organization_id=$1 and p.supplier_id=$2 and p.paid_total>"
      +"coalesce((select sum(sp.amount) from supplier_payments sp where sp.organization_id=p.organization_id and sp.purchase_id=p.id),0) "
      +"union all "
      +"select sp.payment_date,3,sp.created_at,sp.id,'supplier_payment','Supplier payment',0::numeric,sp.amount,"
      +"case when p.id is null then 'supplier_payment' else 'purchase' end,coalesce(p.id,sp.id),coalesce(p.purchase_number,sp.reference),sp.method,sp.reference "
      +"from supplier_payments sp left join suppliers_purchases p on p.id=sp.purchase_id and p.organization_id=sp.organization_id and p.supplier_id=sp.supplier_id "
      +"where sp.organization_id=$1 and sp.supplier_id=$2"
      +") ledger_entries order by transaction_date,sort_order,created_at,transaction_id",
    [req.user.orgId,req.params.id]
  );
  if(!result.rowCount)return fail(res,404,"NOT_FOUND","Supplier not found.");
  const transactions=calculateLedger(result.rows);
  const opening=transactions.find(function(transaction){return transaction.transaction_type==="opening_balance";});
  return ok(res,{
    supplier_id:req.params.id,
    opening_balance:unitsToDecimal(decimalToUnits(opening.debit)-decimalToUnits(opening.credit)),
    payable_balance:transactions[transactions.length-1].running_balance,
    transactions:transactions
  });
});

app.post("/api/suppliers/:id/payments",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const supplierId=uuid.safeParse(req.params.id);
  if(!supplierId.success)return fail(res,400,"VALIDATION_ERROR","Invalid supplier ID.");
  const body={...(req.body||{}),idempotency_key:(req.body&&req.body.idempotency_key)||req.get("Idempotency-Key")};
  const parsed=supplierPaymentSchema.safeParse(body);
  if(!parsed.success)return fail(res,400,"VALIDATION_ERROR","Invalid supplier payment.",parsed.error.issues);
  const request={organization_id:req.user.orgId,supplier_id:supplierId.data,created_by:req.user.sub,...parsed.data};
  try{
    const result=await runTx(async function(client){
      const saved=await recordSupplierPayment(client,request);
      if(!saved.idempotent)await audit(client,req,"create","supplier_payment",saved.payment.id,null,saved.payment);
      return saved;
    });
    return ok(res,result,result.idempotent?200:201);
  }catch(e){
    if(e.code==="SUPPLIER_NOT_FOUND")return fail(res,404,e.code,e.message);
    if(e.code==="PURCHASE_NOT_FOUND")return fail(res,404,e.code,e.message);
    if(e.code==="OVERPAYMENT")return fail(res,409,e.code,e.message,e.details);
    if(e.code==="IDEMPOTENCY_CONFLICT")return fail(res,409,e.code,e.message);
    if(e.code==="23505"){
      const previous=await pool.query(
        "select * from supplier_payments where organization_id=$1 and idempotency_key=$2",
        [request.organization_id,request.idempotency_key]
      );
      if(previous.rowCount){
        if(!samePaymentRequest(previous.rows[0],request))return fail(res,409,"IDEMPOTENCY_CONFLICT","Idempotency key was already used for a different payment.");
        return ok(res,{payment:previous.rows[0],idempotent:true},200);
      }
    }
    console.error(e);return fail(res,500,"SUPPLIER_PAYMENT_FAILED","Unable to record supplier payment.");
  }
});

app.patch("/api/products/:id",auth,roles("manager","inventory"),async function(req,res){
  if(!requireDb(res)) return;
  const p=productSchema.partial().safeParse(req.body);
  if(!p.success) return fail(res,400,"VALIDATION_ERROR","Invalid product data.",p.error.issues);
  try{
    const before=(await pool.query("select * from products where id=$1 and organization_id=$2",[req.params.id,req.user.orgId])).rows[0];
    if(!before) return fail(res,404,"NOT_FOUND","Product not found.");
    const d=p.data;
    if(d.tax_rate!==undefined){d.tax_profile_id=await resolveProductTaxProfile(req.user.orgId,d.tax_rate);delete d.tax_rate;}
    const keys=Object.keys(d).filter(function(k){return d[k]!==undefined;});
    if(!keys.length) return ok(res,before);
    const sets=keys.map(function(k,i){return k+"=$"+(i+2)}).join(",");
    const q=await pool.query("update products set "+sets+",updated_at=now() where id=$1 and organization_id=$"+(keys.length+2)+" returning *",[req.params.id].concat(keys.map(function(k){return d[k]}),[req.user.orgId]));
    await audit(pool,req,"update","product",req.params.id,before,q.rows[0]);
    return ok(res,q.rows[0]);
  }catch(e){if(e.code==="23505")return fail(res,409,"DUPLICATE","SKU or barcode already exists.");return fail(res,500,"UPDATE_FAILED","Unable to update product.");}
});

app.delete("/api/products/:id",auth,roles("manager","inventory"),async function(req,res){
  if(!requireDb(res)) return;
  try{
    const q=await pool.query("update products set is_active=false,updated_at=now() where id=$1 and organization_id=$2 returning id",[req.params.id,req.user.orgId]);
    if(!q.rowCount)return fail(res,404,"NOT_FOUND","Product not found.");
    await audit(pool,req,"archive","product",req.params.id,null,{is_active:false});
    return ok(res,{ok:true});
  }catch(e){return fail(res,500,"DELETE_FAILED","Unable to archive product.");}
});

async function nextNumber(client,orgId,storeId,prefix,kind){
  const settings=(await client.query("select invoice_prefix,invoice_next from business_settings where organization_id=$1 for update",[orgId])).rows[0];
  const pfx=prefix || (settings && settings.invoice_prefix) || (kind==="purchase"?"PUR":"INV");
  const next=settings ? Number(settings.invoice_next) : 1;
  if(settings) await client.query("update business_settings set invoice_next=invoice_next+1,updated_at=now() where organization_id=$1",[orgId]);
  const code=String(next).padStart(6,"0");
  return pfx+"-"+code;
}

app.post("/api/sales",auth,roles("cashier","manager"),async function(req,res){
  if(!requireDb(res)) return;
  try{await ensureGstColumn();}catch(e){return fail(res,500,"TAX_MIGRATION_FAILED","Unable to prepare tax settings.");}
  const p=saleSchema.safeParse(req.body);
  if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid sale.",p.error.issues);
  const d=p.data;
  try{
    const result=await runTx(async function(client){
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
    });
    return ok(res,result,201);
  }catch(e){
    if(e.code==="INSUFFICIENT_STOCK")return fail(res,409,"INSUFFICIENT_STOCK","Not enough stock for "+e.product+".",{available:e.available,requested:e.requested});
    if(e.code==="CUSTOMER_NOT_FOUND"||e.code==="PRODUCT_NOT_FOUND")return fail(res,404,e.code,e.message);
    if(e.code==="STORE_NOT_FOUND")return fail(res,404,e.code,"Store not found.");
    console.error(e);return fail(res,500,"SALE_FAILED","Unable to complete the sale.");
  }
});
function sbSafe(){ return true; }

app.get("/api/invoices",auth,async function(req,res){
  if(!requireDb(res))return;
  // Invoice rows must include the actual payment record; otherwise the UI falls
  // back to "cash" for every invoice even when UPI/card was selected.
  const invoiceSelect="select i.*,coalesce(c.name,'Walk-in customer') customer_name,coalesce((select method from (select p.method,p.created_at from payments p where p.invoice_id=i.id union all select cp.method,cp.created_at from customer_payments cp where cp.invoice_id=i.id) methods order by created_at asc limit 1),'cash') payment_method,greatest(i.paid_total,coalesce((select sum(invoice_payments.amount) from (select p.amount from payments p where p.invoice_id=i.id union all select cp.amount from customer_payments cp where cp.invoice_id=i.id) invoice_payments),0)) payment_amount from invoices i left join customers c on c.id=i.customer_id";
  const r=req.user.role==="owner"
    ? await pool.query(invoiceSelect+" where i.organization_id=$1 order by i.created_at desc limit 200",[req.user.orgId])
    : await pool.query(invoiceSelect+" where i.organization_id=$1 and i.created_by=$2 order by i.created_at desc limit 200",[req.user.orgId,req.user.sub]);
  return ok(res,{items:r.rows});
});

app.get("/api/invoices/:id",auth,async function(req,res){
  if(!requireDb(res))return;
  const match="(i.id::text=$1 or i.invoice_number=$1)";
  const h=req.user.role==="owner"
    ? await pool.query("select i.*,c.name customer_name,c.phone customer_phone from invoices i left join customers c on c.id=i.customer_id where "+match+" and i.organization_id=$2",[req.params.id,req.user.orgId])
    : await pool.query("select i.*,c.name customer_name,c.phone customer_phone from invoices i left join customers c on c.id=i.customer_id where "+match+" and i.organization_id=$2 and i.created_by=$3",[req.params.id,req.user.orgId,req.user.sub]);
  if(!h.rowCount)return fail(res,404,"NOT_FOUND","Invoice not found.");
  const invoice=h.rows[0];
  const items=await pool.query("select ii.*,p.name product_name,p.sku,p.barcode,coalesce((select sum(ri.quantity) from return_items ri join returns r on r.id=ri.return_id where ri.invoice_item_id=ii.id and r.status='completed'),0) returned_quantity from invoice_items ii left join products p on p.id=ii.product_id where ii.invoice_id=$1 order by ii.id",[invoice.id]);
  const payments=await pool.query("select id,invoice_id,method,amount,status,reference,metadata,created_by,created_at from payments where invoice_id=$1 union all select id,invoice_id,method,amount,'paid' status,reference,'{}'::jsonb metadata,created_by,created_at from customer_payments where invoice_id=$1 order by created_at",[invoice.id]);
  return ok(res,{invoice:invoice,items:items.rows,payments:payments.rows});
});

app.post("/api/purchases",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const p=purchaseSchema.safeParse(req.body);if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid purchase.",p.error.issues);
  const d=p.data;
  try{
    const result=await runTx(async function(client){
      if(d.idempotency_key){const old=await client.query("select * from suppliers_purchases where organization_id=$1 and idempotency_key=$2",[req.user.orgId,d.idempotency_key]);if(old.rowCount)return {purchase:old.rows[0],idempotent:true};}
      if(d.supplier_id){
        const supplier=await client.query("select id from suppliers where id=$1 and organization_id=$2 for update",[d.supplier_id,req.user.orgId]);
        if(!supplier.rowCount)throw Object.assign(new Error("Supplier not found"),{code:"SUPPLIER_NOT_FOUND"});
      }
      const storeId=await storeFor(client,req.user.orgId,d.store_id);
      let subtotal=0,taxTotal=0;const lines=[];
      for(const item of d.items){
        const pr=await client.query("select * from products where id=$1 and organization_id=$2 and is_active=true",[item.product_id,req.user.orgId]);
        if(!pr.rowCount)throw Object.assign(new Error("Product not found"),{code:"PRODUCT_NOT_FOUND"});
        const lineBase=Number(item.quantity)*Number(item.unit_cost), tax=lineBase*Number(item.tax_rate)/100;
        subtotal+=lineBase;taxTotal+=tax;lines.push({product:pr.rows[0],quantity:Number(item.quantity),unitCost:Number(item.unit_cost),tax:tax,total:lineBase+tax});
      }
      const total=subtotal+taxTotal, paid=Number(d.payment_amount || 0);if(decimalToUnits(paid.toFixed(4))>decimalToUnits(total.toFixed(4)))throw Object.assign(new Error("Initial payment exceeds purchase total"),{code:"PURCHASE_PAYMENT_EXCEEDS_TOTAL"});const number=await nextNumber(client,req.user.orgId,storeId,"PUR","purchase");
      const purchase=(await client.query("insert into suppliers_purchases(organization_id,store_id,supplier_id,purchase_number,status,currency_code,subtotal,tax_total,total,paid_total,created_by,idempotency_key) values($1,$2,$3,$4,'received',$5,$6,$7,$8,$9,$10,$11) returning *",[req.user.orgId,storeId,d.supplier_id || null,number,d.currency_code,subtotal,taxTotal,total,paid,req.user.sub,d.idempotency_key || null])).rows[0];
      if(d.supplier_id&&decimalToUnits(purchase.paid_total)>0n){
        await client.query(
          "insert into supplier_payments(organization_id,supplier_id,purchase_id,amount,payment_date,method,idempotency_key,created_by) values($1,$2,$3,$4,current_date,$5,$6,$7)",
          [req.user.orgId,d.supplier_id,purchase.id,purchase.paid_total,d.payment_method,crypto.randomUUID(),req.user.sub]
        );
      }
      for(const line of lines){
        await client.query("insert into purchase_items(purchase_id,product_id,quantity,unit_cost,tax_amount,line_total) values($1,$2,$3,$4,$5,$6)",[purchase.id,line.product.id,line.quantity,line.unitCost,line.tax,line.total]);
        await client.query("insert into stock_balances(organization_id,store_id,product_id,quantity) values($1,$2,$3,$4) on conflict(organization_id,store_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now()",[req.user.orgId,storeId,line.product.id,line.quantity]);
        await client.query("insert into stock_movements(organization_id,store_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,created_by) values($1,$2,$3,'purchase',$4,$5,'purchase',$6,$7)",[req.user.orgId,storeId,line.product.id,line.quantity,line.unitCost,purchase.id,req.user.sub]);
        await client.query("update products set purchase_price=$1,updated_at=now() where id=$2 and organization_id=$3",[line.unitCost,line.product.id,req.user.orgId]);
      }
      await audit(client,req,"create","purchase",purchase.id,null,purchase);
      return {purchase:purchase,idempotent:false};
    });
    return ok(res,result,201);
  }catch(e){if(e.code==="PRODUCT_NOT_FOUND")return fail(res,404,e.code,e.message);if(e.code==="SUPPLIER_NOT_FOUND")return fail(res,404,e.code,e.message);if(e.code==="PURCHASE_PAYMENT_EXCEEDS_TOTAL")return fail(res,400,"PAYMENT_EXCEEDS_PURCHASE_TOTAL","Initial payment cannot exceed the purchase total.");console.error(e);return fail(res,500,"PURCHASE_FAILED","Unable to receive purchase.");}
});

app.get("/api/purchases",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const r=await pool.query("select p.*,coalesce(s.name,'Unknown supplier') supplier_name,coalesce(json_agg(json_build_object('product_id',pi.product_id,'product_name',pr.name,'sku',pr.sku,'quantity',pi.quantity,'unit_cost',pi.unit_cost,'line_total',pi.line_total)) filter (where pi.id is not null),'[]'::json) items from suppliers_purchases p left join suppliers s on s.id=p.supplier_id left join purchase_items pi on pi.purchase_id=p.id left join products pr on pr.id=pi.product_id where p.organization_id=$1 group by p.id,s.name order by p.created_at desc limit 200",[req.user.orgId]);
  return ok(res,{items:r.rows});
});

app.post("/api/returns",auth,roles("manager"),async function(req,res){
  if(!requireDb(res))return;
  const p=returnSchema.safeParse(req.body);if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid return.",p.error.issues);
  const d=p.data;
  try{
    const result=await runTx(async function(client){
      if(d.idempotency_key){const old=await client.query("select * from returns where organization_id=$1 and idempotency_key=$2",[req.user.orgId,d.idempotency_key]);if(old.rowCount)return {return:old.rows[0],idempotent:true};}
      const invoice=(await client.query("select * from invoices where id=$1 and organization_id=$2 for update",[d.invoice_id,req.user.orgId])).rows[0];
      if(!invoice)throw Object.assign(new Error("Invoice not found"),{code:"INVOICE_NOT_FOUND"});
      const storeId=await storeFor(client,req.user.orgId,d.store_id || invoice.store_id);
      let total=0;const lines=[];
      for(const item of d.items){
        const row=(await client.query("select ii.*,coalesce((select sum(ri.quantity) from return_items ri join returns r on r.id=ri.return_id where ri.invoice_item_id=ii.id and r.status='completed'),0) returned from invoice_items ii where ii.id=$1 and ii.invoice_id=$2",[item.invoice_item_id,d.invoice_id])).rows[0];
        if(!row)throw Object.assign(new Error("Invoice item not found"),{code:"ITEM_NOT_FOUND"});
        const remaining=Number(row.quantity)-Number(row.returned);
        if(Number(item.quantity)>remaining)throw Object.assign(new Error("Return quantity exceeds sold quantity"),{code:"RETURN_QTY_EXCEEDED",remaining:remaining});
        const amount=(Number(row.line_total)/Number(row.quantity))*Number(item.quantity);
        total+=amount;lines.push({row,quantity:Number(item.quantity),amount:amount});
      }
      const number=await nextNumber(client,req.user.orgId,storeId,"RET","return");
      const ret=(await client.query("insert into returns(organization_id,store_id,invoice_id,customer_id,return_number,status,reason,total,created_by,idempotency_key) values($1,$2,$3,$4,$5,'completed',$6,$7,$8,$9) returning *",[req.user.orgId,storeId,invoice.id,invoice.customer_id,number,d.reason || null,total,req.user.sub,d.idempotency_key || null])).rows[0];
      for(const line of lines){
        await client.query("insert into return_items(return_id,invoice_item_id,product_id,quantity,refund_amount) values($1,$2,$3,$4,$5)",[ret.id,line.row.id,line.row.product_id,line.quantity,line.amount]);
        if(line.row.product_id){
          await client.query("insert into stock_balances(organization_id,store_id,product_id,quantity) values($1,$2,$3,$4) on conflict(organization_id,store_id,product_id) do update set quantity=stock_balances.quantity+excluded.quantity,updated_at=now()",[req.user.orgId,storeId,line.row.product_id,line.quantity]);
          await client.query("insert into stock_movements(organization_id,store_id,product_id,movement_type,quantity,reference_type,reference_id,created_by) values($1,$2,$3,'sale_return',$4,'return',$5,$6)",[req.user.orgId,storeId,line.row.product_id,line.quantity,ret.id,req.user.sub]);
        }
      }
      await client.query("insert into refund_transactions(organization_id,return_id,method,amount,status) values($1,$2,$3,$4,'completed')",[req.user.orgId,ret.id,d.payment_method,total]);
      const returnedTotal=(await client.query("select coalesce(sum(total),0) total from returns where invoice_id=$1 and status='completed'",[invoice.id])).rows[0].total;
      const newStatus=Number(returnedTotal)>=Number(invoice.grand_total) ? "refunded" : invoice.status;
      await client.query("update invoices set status=$1,updated_at=now() where id=$2",[newStatus,invoice.id]);
      await audit(client,req,"create","return",ret.id,null,ret);
      return {return:ret,idempotent:false};
    });
    return ok(res,result,201);
  }catch(e){
    if(e.code==="INVOICE_NOT_FOUND"||e.code==="ITEM_NOT_FOUND")return fail(res,404,e.code,e.message);
    if(e.code==="RETURN_QTY_EXCEEDED")return fail(res,409,e.code,"Return quantity exceeds the remaining quantity.",{remaining:e.remaining});
    console.error(e);return fail(res,500,"RETURN_FAILED","Unable to process return.");
  }
});

app.post("/api/inventory/adjust",auth,roles("manager","inventory"),async function(req,res){
  if(!requireDb(res))return;
  const p=adjustmentSchema.safeParse(req.body);if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid stock adjustment.",p.error.issues);
  const d=p.data;
  try{
    const result=await runTx(async function(client){
      if(d.idempotency_key){const old=await client.query("select id from stock_movements where organization_id=$1 and idempotency_key=$2",[req.user.orgId,d.idempotency_key]);if(old.rowCount)return {id:old.rows[0].id,idempotent:true};}
      const storeId=await storeFor(client,req.user.orgId,d.store_id);
      const product=await client.query("select id,name,purchase_price from products where id=$1 and organization_id=$2 and is_active=true",[d.product_id,req.user.orgId]);
      if(!product.rowCount)throw Object.assign(new Error("Product not found"),{code:"PRODUCT_NOT_FOUND"});
      const current=await client.query("select quantity from stock_balances where organization_id=$1 and store_id=$2 and product_id=$3 for update",[req.user.orgId,storeId,d.product_id]);
      const oldQty=current.rowCount?Number(current.rows[0].quantity):0,newQty=oldQty+Number(d.quantity);
      if(newQty<0)throw Object.assign(new Error("Stock cannot become negative"),{code:"NEGATIVE_STOCK",available:oldQty});
      await client.query("insert into stock_balances(organization_id,store_id,product_id,quantity) values($1,$2,$3,$4) on conflict(organization_id,store_id,product_id) do update set quantity=excluded.quantity,updated_at=now()",[req.user.orgId,storeId,d.product_id,newQty]);
      const movement=(await client.query("insert into stock_movements(organization_id,store_id,product_id,movement_type,quantity,unit_cost,reason,created_by,idempotency_key) values($1,$2,$3,'adjustment',$4,$5,$6,$7,$8) returning *",[req.user.orgId,storeId,d.product_id,d.quantity,product.rows[0].purchase_price,d.reason,req.user.sub,d.idempotency_key || null])).rows[0];
      await audit(client,req,"adjust","stock",d.product_id,{quantity:oldQty},{quantity:newQty,reason:d.reason});
      return {movement:movement,quantity:newQty,idempotent:false};
    });
    return ok(res,result,201);
  }catch(e){if(e.code==="NEGATIVE_STOCK")return fail(res,409,e.code,"Stock cannot become negative.",{available:e.available});if(e.code==="PRODUCT_NOT_FOUND")return fail(res,404,e.code,e.message);console.error(e);return fail(res,500,"ADJUSTMENT_FAILED","Unable to adjust stock.");}
});

app.get("/api/inventory/movements",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const r=await pool.query("select sm.*,p.name product_name from stock_movements sm join products p on p.id=sm.product_id where sm.organization_id=$1 order by sm.created_at desc limit 500",[req.user.orgId]);
  return ok(res,{items:r.rows});
});

app.get("/api/reports/summary",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const range=String(req.query.range || "month");
  const days=range==="today"?1:range==="week"?7:range==="year"?365:30;
  const sales=await pool.query("select coalesce(sum(grand_total),0) sales,count(*) bills,coalesce(avg(grand_total),0) avg_bill from invoices where organization_id=$1 and status not in('cancelled') and created_at>=now()-($2||' days')::interval",[req.user.orgId,String(days)]);
  const payments=await pool.query("select method,coalesce(sum(amount),0) total from payments where organization_id=$1 and created_at>=now()-($2||' days')::interval group by method order by total desc",[req.user.orgId,String(days)]);
  const top=await pool.query("select ii.product_id,ii.description product_name,sum(ii.quantity) quantity,sum(ii.line_total) total from invoice_items ii join invoices i on i.id=ii.invoice_id where i.organization_id=$1 and i.status<>'cancelled' and i.created_at>=now()-($2||' days')::interval group by ii.product_id,ii.description order by total desc limit 10",[req.user.orgId,String(days)]);
  const low=await pool.query("select p.id,p.name,p.min_stock,coalesce(sum(sb.quantity),0) stock from products p left join stock_balances sb on sb.product_id=p.id and sb.organization_id=p.organization_id where p.organization_id=$1 and p.is_active=true group by p.id order by stock asc limit 20",[req.user.orgId]);
  return ok(res,{range:range,sales:sales.rows[0],payments:payments.rows,top_products:top.rows,stock:low.rows});
});

app.get("/api/dashboard",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const [sales,bills,low,outstanding]=await Promise.all([
    pool.query("select coalesce(sum(grand_total),0) total from invoices where organization_id=$1 and status<>'cancelled' and created_at::date=current_date",[req.user.orgId]),
    pool.query("select count(*) count from invoices where organization_id=$1 and created_at::date=current_date",[req.user.orgId]),
    pool.query("select count(*) count from products p where p.organization_id=$1 and p.is_active=true and p.min_stock>0 and (select coalesce(sum(sb.quantity),0) from stock_balances sb where sb.product_id=p.id and sb.organization_id=p.organization_id)<p.min_stock",[req.user.orgId]),
    pool.query("select coalesce(sum(greatest(i.grand_total-i.paid_total,0)),0) total from invoices i where i.organization_id=$1 and i.status in('issued','partially_paid')",[req.user.orgId])
  ]);
  return ok(res,{sales:sales.rows[0].total,bills:bills.rows[0].count,lowStock:low.rows[0].count,outstanding:outstanding.rows[0].total});
});

app.get("/api/business-profile",auth,async function(req,res){
  if(!requireDb(res))return;
  try{
    await ensureGstColumn();
    const [o,b]=await Promise.all([
      pool.query("select name,country_code,currency_code,timezone,tax_registration_number,tax_registration_type,gst_enabled from organizations where id=$1",[req.user.orgId]),
      pool.query("select tax_mode from business_settings where organization_id=$1",[req.user.orgId])
    ]);
    return ok(res,{...o.rows[0],...(b.rows[0]||{})});
  }catch(e){return fail(res,500,"BUSINESS_PROFILE_FAILED","Unable to load business tax settings.");}
});
app.get("/api/settings",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  try{await ensureGstColumn();}catch(e){return fail(res,500,"SETTINGS_MIGRATION_FAILED","Unable to prepare business settings.");}
  const [o,b]=await Promise.all([
    pool.query("select id,name,legal_name,country_code,currency_code,timezone,locale,tax_registration_number,tax_registration_type,gst_enabled,address,business_mode from organizations where id=$1",[req.user.orgId]),
    pool.query("select * from business_settings where organization_id=$1",[req.user.orgId])
  ]);
  return ok(res,{organization:{...o.rows[0],business_mode:normalizeBusinessMode(o.rows[0]?.business_mode)},business:b.rows[0]});
});
app.patch("/api/business-mode",auth,async function(req,res){
  if(!requireDb(res))return;
  if(!canChangeBusinessMode(req.user))return fail(res,403,"FORBIDDEN","Only the organization owner can change business mode.");
  if(!validateBusinessModePayload(req.body))return fail(res,400,"VALIDATION_ERROR","Business mode must be either retail or restaurant.");
  try{
    const businessMode=await updateOrganizationBusinessMode({
      pool,
      orgId:req.user.orgId,
      userId:req.user.sub,
      businessMode:req.body.business_mode,
      ipAddress:req.ip,
      userAgent:req.get("user-agent")||null
    });
    return ok(res,{business_mode:businessMode});
  }catch(e){
    if(e.code==="ORGANIZATION_NOT_FOUND")return fail(res,404,"NOT_FOUND","Organization not found.");
    if(e.code==="RESTAURANT_ORDERS_ACTIVE")return fail(res,409,e.code,e.message,e.details);
    console.error("Business mode update failed",e);
    return fail(res,500,"BUSINESS_MODE_UPDATE_FAILED","Unable to update business mode.");
  }
});
app.patch("/api/settings",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  try{await ensureGstColumn();}catch(e){return fail(res,500,"SETTINGS_MIGRATION_FAILED","Unable to prepare business settings.");}
  const p=z.object({
    name:z.string().trim().min(1).max(200).optional(),
    legal_name:z.string().max(200).optional().nullable(),
    country_code:z.string().regex(/^[A-Za-z]{2}$/).optional(),
    currency_code:z.string().regex(/^[A-Za-z]{3}$/).optional(),
    timezone:z.string().max(80).optional(),
    locale:z.string().max(20).optional(),
    tax_registration_number:z.string().max(100).optional().nullable(),
    tax_registration_type:z.string().max(50).optional().nullable(),
    gst_enabled:z.boolean().optional(),
    invoice_prefix:z.string().regex(/^[A-Za-z0-9_-]{1,12}$/).optional(),
    tax_mode:z.enum(["inclusive","exclusive"]).optional(),
    negative_stock_allowed:z.boolean().optional(),
    default_payment_method:z.enum(["cash","upi","card","bank","other"]).optional(),
    receipt_width:z.enum(["58mm","80mm","A4"]).optional()
  }).safeParse(req.body);
  if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid settings.",p.error.issues);
  try{
    const result=await runTx(async function(client){
      const before=(await client.query("select * from organizations where id=$1",[req.user.orgId])).rows[0];
      const d=p.data, orgKeys=["name","legal_name","country_code","currency_code","timezone","locale","tax_registration_number","tax_registration_type","gst_enabled"];
      const keys=Object.keys(d).filter(function(k){return orgKeys.includes(k) && d[k]!==undefined;});
      if(keys.length)await client.query("update organizations set "+keys.map(function(k,i){return k+"=$"+(i+2)}).join(",")+",updated_at=now() where id=$1",[req.user.orgId].concat(keys.map(function(k){return d[k]})));
      const bsKeys=["invoice_prefix","tax_mode","negative_stock_allowed","default_payment_method","receipt_width"];
      const bk=Object.keys(d).filter(function(k){return bsKeys.includes(k)&&d[k]!==undefined;});
      if(bk.length)await client.query("update business_settings set "+bk.map(function(k,i){return k+"=$"+(i+2)}).join(",")+",updated_at=now() where organization_id=$1",[req.user.orgId].concat(bk.map(function(k){return d[k]})));
      await audit(client,req,"update","settings",req.user.orgId,before,d);
      return {ok:true};
    });
    return ok(res,result);
  }catch(e){console.error(e);return fail(res,500,"SETTINGS_FAILED","Unable to update settings.");}
});


app.post("/api/users",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  try{
    await ensureTeamPermissionsColumn();
    const p=z.object({email:z.string().email().max(320),display_name:z.string().trim().min(1).max(120),password:z.string().min(8).max(128)}).safeParse(req.body);
    if(!p.success)return fail(res,400,"VALIDATION_ERROR","Enter a valid email, name, and password of at least 8 characters.",p.error.issues);
    const result=await runTx(async function(client){
      const exists=await client.query("select 1 from users where lower(email)=lower($1)",[p.data.email]);
      if(exists.rowCount)throw Object.assign(new Error("Email exists"),{code:"EMAIL_EXISTS"});
      const passwordHash=await bcrypt.hash(p.data.password,12);
      const created=(await client.query("insert into users(email,password_hash,display_name,is_verified) values(lower($1),$2,$3,true) returning id,email,display_name,is_active,created_at",[p.data.email,passwordHash,p.data.display_name])).rows[0];
      const permissions=["billing","customers","inventory"];
      await client.query("insert into organization_users(organization_id,user_id,role,permissions) values($1,$2,'cashier',$3)",[req.user.orgId,created.id,JSON.stringify(permissions)]);
      await audit(client,req,"create","team_user",created.id,null,{email:created.email,role:"cashier",permissions:permissions});
      return {...created,role:"cashier",permissions:permissions};
    });
    return ok(res,result,201);
  }catch(e){
    if(e.code==="EMAIL_EXISTS")return fail(res,409,"EMAIL_EXISTS","An account with this email already exists.");
    console.error(e);return fail(res,500,"USER_CREATE_FAILED","Unable to create the staff account.");
  }
});
app.get("/api/users",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  await ensureTeamPermissionsColumn();
  const r=await pool.query("select u.id,u.email,u.display_name,u.phone,u.is_verified,u.is_active,ou.role,ou.permissions,ou.created_at from users u join organization_users ou on ou.user_id=u.id where ou.organization_id=$1 order by ou.created_at",[req.user.orgId]);
  return ok(res,{items:r.rows});
});
app.patch("/api/users/:id/role",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const p=z.object({role:z.enum(["owner","cashier"])}).safeParse(req.body);
  if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid role.");
  if(req.params.id===req.user.sub && p.data.role!=="owner")return fail(res,400,"SELF_DEMOTION_BLOCKED","You cannot remove your own owner access.");
  try{
    const q=await pool.query("update organization_users set role=$1 where organization_id=$2 and user_id=$3 returning *",[p.data.role,req.user.orgId,req.params.id]);
    if(!q.rowCount)return fail(res,404,"NOT_FOUND","User is not part of this organization.");
    await audit(pool,req,"update","user_role",req.params.id,null,{role:p.data.role});
    return ok(res,q.rows[0]);
  }catch(e){return fail(res,500,"ROLE_UPDATE_FAILED","Unable to update role.");}
});

app.post("/api/imports/preview",auth,roles("owner","admin","manager"),async function(req,res){
  if(!requireDb(res))return;
  const p=z.object({entity_type:z.enum(["products","customers","suppliers"]),source_filename:z.string().max(255).optional(),rows:z.array(z.record(z.string(),z.any())).max(5000)}).safeParse(req.body);
  if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid import payload.",p.error.issues);
  const d=p.data,errors=[],valid=[];
  d.rows.forEach(function(row,index){const name=String(row.name||row.Name||"").trim();if(!name)errors.push({row:index+1,field:"name",message:"Name is required."});else valid.push({row:index+1,data:row});});
  return ok(res,{entity_type:d.entity_type,total_rows:d.rows.length,valid_rows:valid.length,invalid_rows:errors.length,errors:errors.slice(0,200),preview:valid.slice(0,20)});
});
app.post("/api/imports/commit",auth,roles("owner","admin","manager"),async function(req,res){
  if(!requireDb(res))return;
  const p=z.object({entity_type:z.enum(["products","customers","suppliers"]),source_filename:z.string().max(255).optional(),rows:z.array(z.record(z.string(),z.any())).max(5000)}).safeParse(req.body);
  if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid import payload.",p.error.issues);
  const d=p.data;
  try{
    const result=await runTx(async function(client){
      const job=(await client.query("insert into import_jobs(organization_id,entity_type,status,source_filename,total_rows,created_by) values($1,$2,'processing',$3,$4,$5) returning *",[req.user.orgId,d.entity_type,d.source_filename||null,d.rows.length,req.user.sub])).rows[0];
      let valid=0;const errors=[];
      for(let i=0;i<d.rows.length;i++){
        const row=d.rows[i],name=String(row.name||row.Name||"").trim();
        if(!name){errors.push({row:i+1,message:"Name is required."});continue;}
        try{
          if(d.entity_type==="products"){
            const price=Number(row.selling_price??row.price??row.SellingPrice??0),purchase=Number(row.purchase_price??row.PurchasePrice??0),min=Number(row.min_stock??row.MinStock??0);
            if(!Number.isFinite(price)||price<0||!Number.isFinite(purchase)||purchase<0||!Number.isFinite(min)||min<0)throw new Error("Invalid numeric product value");
            await client.query("insert into products(organization_id,name,sku,barcode,selling_price,purchase_price,min_stock,currency_code) values($1,$2,$3,$4,$5,$6,$7,(select currency_code from organizations where id=$1))",[req.user.orgId,name,row.sku||row.SKU||null,row.barcode||row.Barcode||null,price,purchase,min]);
          }else if(d.entity_type==="customers"){
            await client.query("insert into customers(organization_id,name,phone,email,tax_id) values($1,$2,$3,$4,$5)",[req.user.orgId,name,row.phone||row.Phone||null,row.email||row.Email||null,row.tax_id||row.taxId||null]);
          }else{
            await client.query("insert into suppliers(organization_id,name,phone,email,tax_id) values($1,$2,$3,$4,$5)",[req.user.orgId,name,row.phone||row.Phone||null,row.email||row.Email||null,row.tax_id||row.taxId||null]);
          }
          valid++;
        }catch(e){errors.push({row:i+1,message:e.code==="23505"?"Duplicate unique value":e.message});}
      }
      await client.query("update import_jobs set status=$1,valid_rows=$2,invalid_rows=$3,errors=$4,completed_at=now() where id=$5",errors.length&&valid===0?"failed":"completed",valid,errors.length,JSON.stringify(errors.slice(0,500)),job.id);
      await audit(client,req,"import",d.entity_type,job.id,null,{valid_rows:valid,invalid_rows:errors.length});
      return {job_id:job.id,status:errors.length&&valid===0?"failed":"completed",total_rows:d.rows.length,valid_rows:valid,invalid_rows:errors.length,errors:errors.slice(0,200)};
    });
    return ok(res,result,201);
  }catch(e){console.error(e);return fail(res,500,"IMPORT_FAILED","Import could not be completed.");}
});
app.get("/api/imports",auth,roles("owner","admin","manager"),async function(req,res){
  if(!requireDb(res))return;
  const r=await pool.query("select * from import_jobs where organization_id=$1 order by created_at desc limit 100",[req.user.orgId]);
  return ok(res,{items:r.rows});
});

app.get("/api/audit",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const r=await pool.query("select a.*,u.display_name from audit_logs a left join users u on u.id=a.user_id where a.organization_id=$1 order by a.created_at desc limit 300",[req.user.orgId]);
  return ok(res,{items:r.rows});
});

app.get("/api/notifications",auth,roles("owner"),async function(req,res){
  if(!requireDb(res))return;
  const r=await pool.query("select * from notifications where organization_id=$1 and (user_id=$2 or user_id is null) order by created_at desc limit 100",[req.user.orgId,req.user.sub]);
  return ok(res,{items:r.rows});
});

app.post("/api/offline/sync",auth,async function(req,res){
  if(!requireDb(res))return;
  const p=z.object({device_id:z.string().min(1).max(200),operations:z.array(z.object({operation_key:z.string().min(8).max(200),operation_type:z.enum(["sale","stock_adjustment"]),payload:z.record(z.string(),z.any())})).max(200)}).safeParse(req.body);
  if(!p.success)return fail(res,400,"VALIDATION_ERROR","Invalid offline operations.",p.error.issues);
  if(req.user.role!=="owner"&&p.data.operations.some(function(op){return op.operation_type!=="sale";}))return fail(res,403,"FORBIDDEN","Normal Users may only queue sales while offline.");
  const results=[];
  for(const op of p.data.operations){
    try{
      const row=await pool.query("insert into offline_operations(organization_id,device_id,operation_key,operation_type,payload,status) values($1,$2,$3,$4,$5,'queued') on conflict(organization_id,operation_key) do nothing returning id",[req.user.orgId,p.data.device_id,op.operation_key,op.operation_type,JSON.stringify(op.payload)]);
      results.push({operation_key:op.operation_key,accepted:true,duplicate:!row.rowCount});
    }catch(e){results.push({operation_key:op.operation_key,accepted:false,error:"Unable to queue operation"});}
  }
  return ok(res,{results:results});
});


const RAZORPAY_TEST_AMOUNT_PAISE = 100;
function razorpayTestClient(){
 const keyId=process.env.RAZORPAY_KEY_ID||"";
 const keySecret=process.env.RAZORPAY_KEY_SECRET||"";
 if(!keyId||!keySecret)throw Object.assign(new Error("Razorpay Test API keys are not configured on the server."),{code:"RAZORPAY_NOT_CONFIGURED"});
 if(!keyId.startsWith("rzp_test_"))throw Object.assign(new Error("This integration is restricted to Razorpay Test Mode."),{code:"RAZORPAY_TEST_MODE_REQUIRED"});
 return {client:new Razorpay({key_id:keyId,key_secret:keySecret}),keyId:keyId,keySecret:keySecret};
}
function razorpayProviderError(res,error,operation){
 const status=Number(error?.statusCode||error?.status||0);
 if(status===401||status===403)return fail(res,401,"RAZORPAY_AUTH_FAILED","Razorpay rejected the configured Test API credentials.");
 if(error?.code==="RAZORPAY_NOT_CONFIGURED")return fail(res,503,"RAZORPAY_NOT_CONFIGURED",error.message);
 if(error?.code==="RAZORPAY_TEST_MODE_REQUIRED")return fail(res,503,"RAZORPAY_TEST_MODE_REQUIRED",error.message);
 console.error("Razorpay "+operation+" failed:",error?.message||"Unknown provider error");
 return fail(res,500,"RAZORPAY_"+operation.toUpperCase()+"_FAILED","Razorpay could not complete the test payment request.");
}
app.post("/api/create-order",auth,roles("owner","admin"),async function(req,res){
 if(!requireDb(res))return;
 let gateway;
 try{gateway=razorpayTestClient();}catch(e){return razorpayProviderError(res,e,"create_order");}
 try{
  const order=await gateway.client.orders.create({
   amount:RAZORPAY_TEST_AMOUNT_PAISE,
   currency:"INR",
   receipt:"pvgtest_"+crypto.randomBytes(8).toString("hex"),
   notes:{organization_id:String(req.user.orgId),user_id:String(req.user.sub),purpose:"puravigal_pos_upgrade_test"}
  });
  return ok(res,{order_id:order.id,amount:order.amount,currency:order.currency,key_id:gateway.keyId,test_mode:true,purpose:"upgrade_test"});
 }catch(e){return razorpayProviderError(res,e,"create_order");}
});
app.post("/api/verify-payment",auth,roles("owner","admin"),async function(req,res){
 if(!requireDb(res))return;
 const parsed=z.object({
  razorpay_order_id:z.string().min(1).max(100),
  razorpay_payment_id:z.string().min(1).max(100),
  razorpay_signature:z.string().regex(/^[a-f0-9]{64}$/i)
 }).safeParse(req.body);
 if(!parsed.success)return fail(res,400,"PAYMENT_FIELDS_REQUIRED","Order ID, payment ID and payment signature are required.");
 let gateway;
 try{gateway=razorpayTestClient();}catch(e){return razorpayProviderError(res,e,"verify_payment");}
 const d=parsed.data;
 const expected=crypto.createHmac("sha256",gateway.keySecret).update(d.razorpay_order_id+"|"+d.razorpay_payment_id).digest();
 const supplied=Buffer.from(d.razorpay_signature,"hex");
 if(expected.length!==supplied.length||!crypto.timingSafeEqual(expected,supplied))return fail(res,400,"PAYMENT_SIGNATURE_INVALID","Payment signature verification failed. No subscription was changed.");
 try{
  const order=await gateway.client.orders.fetch(d.razorpay_order_id);
  if(String(order.notes?.organization_id||"")!==String(req.user.orgId)||order.notes?.purpose!=="puravigal_pos_upgrade_test")return fail(res,400,"PAYMENT_ORDER_MISMATCH","This test order does not belong to the signed-in organization.");
  if(Number(order.amount)!==RAZORPAY_TEST_AMOUNT_PAISE||String(order.currency)!=="INR")return fail(res,400,"PAYMENT_AMOUNT_MISMATCH","The test order amount or currency is not valid.");
  let payment=await gateway.client.payments.fetch(d.razorpay_payment_id);
  if(String(payment.order_id)!==String(order.id))return fail(res,400,"PAYMENT_ORDER_MISMATCH","This payment does not belong to the Razorpay test order.");
  if(Number(payment.amount)!==RAZORPAY_TEST_AMOUNT_PAISE||String(payment.currency)!=="INR")return fail(res,400,"PAYMENT_AMOUNT_MISMATCH","The test payment amount or currency is not valid.");
  /* Some Razorpay accounts leave checkout payments authorized until captured.
     Capture only this server-created ₹1 test order, then verify the final state. */
  if(String(payment.status)==="authorized"){
   await gateway.client.payments.capture(payment.id,RAZORPAY_TEST_AMOUNT_PAISE,"INR");
   payment=await gateway.client.payments.fetch(d.razorpay_payment_id);
  }
  if(String(payment.status)!=="captured")return fail(res,400,"PAYMENT_NOT_CONFIRMED","Razorpay has not captured this test payment. Current payment status: "+String(payment.status||"unknown")+". No subscription was changed.");
  return ok(res,{verified:true,test_mode:true,amount:payment.amount,currency:payment.currency,payment_id:payment.id,payment_status:payment.status,subscription_activated:false,message:"Razorpay Test Mode payment captured and signature verified. No live charge or subscription activation occurred."});
 }catch(e){return razorpayProviderError(res,e,"verify_payment");}
});

app.use(express.static(FRONTEND_DIST,{index:"index.html"}));
app.use(function(req,res,next){
  if(req.method==="GET" && req.accepts("html")){
    return res.sendFile(path.join(FRONTEND_DIST,"index.html"),function(err){
      if(err) return next();
    });
  }
  return next();
});
app.use(function(err,req,res,next){console.error(err);return fail(res,500,"INTERNAL_ERROR","Something went wrong.");});
const port=Number(process.env.PORT || 4000);
app.listen(port,function(){console.log("Puravigal POS API listening on :"+port);});
