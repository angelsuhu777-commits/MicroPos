import "dotenv/config";
import crypto from "node:crypto";
import pg from "pg";
import jwt from "jsonwebtoken";

const { Client } = pg;
const EXPECTED_DB = "puravigal_pos_local";
const PERMISSIONS = ["billing", "customers", "inventory", "products", "purchases", "suppliers", "reports", "returns", "settings"];
const BASELINE_TABLES = new Set(["role_permissions", "plans", "units"]);

function localConfig() {
  if (process.env.NODE_ENV === "production") throw new Error("Local seeding is disabled in production.");
  if (process.env.LOCAL_DEV_AUTH !== "true") throw new Error("Set LOCAL_DEV_AUTH=true in server/.env.");
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
  const url = new URL(process.env.DATABASE_URL);
  if (!["localhost", "127.0.0.1"].includes(url.hostname.toLowerCase())) throw new Error("Refusing non-local DATABASE_URL host.");
  if (decodeURIComponent(url.pathname.replace(/^\/+/, "")) !== EXPECTED_DB) throw new Error("Database must be exactly " + EXPECTED_DB + ".");
  const secret = process.env.JWT_SECRET || "";
  if (secret.length < 32 || /replace|example|change.?me|placeholder/i.test(secret)) throw new Error("Set a generated local-only JWT_SECRET of at least 32 characters.");
  return { connectionString: process.env.DATABASE_URL, secret };
}

function quotedIdentifier(value) {
  return '"' + String(value).replaceAll('"', '""') + '"';
}

async function assertEmpty(client) {
  const schema = await client.query("SELECT to_regclass('public.organizations') AS name");
  if (!schema.rows[0]?.name) throw new Error("Schema missing; run npm run local:db:setup first.");
  const tables = await client.query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
  for (const row of tables.rows) {
    if (BASELINE_TABLES.has(row.tablename)) continue;
    const sql = "SELECT EXISTS (SELECT 1 FROM public." + quotedIdentifier(row.tablename) + " LIMIT 1) AS populated";
    const result = await client.query(sql);
    if (result.rows[0].populated) {
      throw new Error("Refusing to seed non-empty database: " + row.tablename + " contains rows. Reset only the local Compose volume first.");
    }
  }
}

async function main() {
  const config = localConfig();
  const client = new Client({ connectionString: config.connectionString, ssl: false, connectionTimeoutMillis: 5000 });
  await client.connect();

  try {
    await assertEmpty(client);
    await client.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS accounts_user_id uuid");
    await client.query("CREATE UNIQUE INDEX IF NOT EXISTS users_accounts_user_id_unique ON users(accounts_user_id) WHERE accounts_user_id IS NOT NULL");
    await client.query("BEGIN");

    try {
      const uuid = () => crypto.randomUUID();
      const org = uuid(), store = uuid(), user = uuid(), syntheticAccountsUserId = uuid();
      const customer1 = uuid(), customer2 = uuid(), supplier1 = uuid(), supplier2 = uuid();
      const grocery = uuid(), beverages = uuid(), homeCare = uuid(), tax = uuid();
      const rice = uuid(), tea = uuid(), soap = uuid(), invoice = uuid(), purchase = uuid();
      const teaOptions = uuid(), teaHalf = uuid(), teaFull = uuid();
      const teaExtras = uuid(), extraMilk = uuid(), extraSugar = uuid();
      const takeawayOrder = uuid(), deliveryOrder = uuid();

      await client.query(
        "INSERT INTO organizations(id,name,country_code,currency_code,gst_enabled,timezone,locale,business_mode) VALUES($1,'Puravigal Local Test','IN','INR',false,'Asia/Kolkata','en-IN','retail')",
        [org]
      );
      await client.query(
        "INSERT INTO users(id,email,display_name,is_verified,is_active,accounts_user_id) VALUES($1,'owner@puravigal.local','Local Test Owner',true,true,$2)",
        [user, syntheticAccountsUserId]
      );
      await client.query(
        "INSERT INTO organization_users(organization_id,user_id,role,permissions) VALUES($1,$2,'owner',$3)",
        [org, user, JSON.stringify(PERMISSIONS)]
      );
      await client.query("INSERT INTO stores(id,organization_id,name,code) VALUES($1,$2,'Main Test Store','MAIN')", [store, org]);
      await client.query(
        `INSERT INTO restaurant_orders
          (id,organization_id,store_id,table_id,order_type,customer_name,customer_phone,delivery_address,token_date,token_number,created_by)
         VALUES($1,$2,$3,NULL,'takeaway','Demo Takeaway','9000000001',NULL,CURRENT_DATE,1,$4),
               ($5,$2,$3,NULL,'delivery','Demo Delivery','9000000002','1 Demo Street',CURRENT_DATE,2,$4)`,
        [takeawayOrder,org,store,user,deliveryOrder]
      );
      await client.query(
        `INSERT INTO restaurant_daily_tokens(organization_id,store_id,token_date,last_token)
         VALUES($1,$2,CURRENT_DATE,2)`,
        [org,store]
      );
      await client.query(
        `INSERT INTO restaurant_tables(organization_id,store_id,table_number,capacity,area,sort_order,created_by) VALUES
          ($1,$2,'T1',2,'Main',1,$3),($1,$2,'T2',2,'Main',2,$3),
          ($1,$2,'T3',4,'Main',3,$3),($1,$2,'Family-1',8,'Family',4,$3),
          ($1,$2,'T4-MOVE',2,'Main',5,$3),($1,$2,'T5-MERGE',2,'Main',6,$3)`,
        [org, store, user]
      );
      await client.query("INSERT INTO business_settings(organization_id,invoice_prefix,invoice_next) VALUES($1,'INV-LOCAL',2)", [org]);
      await client.query(
        "INSERT INTO tax_profiles(id,organization_id,name,country_code,rate,components,is_zero_rated,is_exempt) VALUES($1,$2,'Local Test - No Tax','IN',0,'[]'::jsonb,false,false)",
        [tax, org]
      );
      await client.query(
        "INSERT INTO categories(id,organization_id,name) VALUES($1,$2,'Grocery'),($3,$2,'Beverages'),($4,$2,'Home Care')",
        [grocery, org, beverages, homeCare]
      );
      await client.query(
        "INSERT INTO products(id,organization_id,category_id,name,sku,description,purchase_price,selling_price,currency_code,tax_profile_id,min_stock) VALUES " +
        "($1,$2,$3,'Demo Rice 1 kg','LOCAL-RICE-001','Local sample product',25,60,'INR',$6,5)," +
        "($4,$2,$5,'Demo Tea 250 g','LOCAL-TEA-001','Local sample product',80,120,'INR',$6,3)," +
        "($7,$2,$8,'Demo Soap Bar','LOCAL-SOAP-001','Local sample product',18,30,'INR',$6,4)",
        [rice, org, grocery, tea, beverages, tax, soap, homeCare]
      );
      await client.query(
        `INSERT INTO restaurant_product_option_sets(id,organization_id,product_id,version,created_by,updated_by)
         VALUES($1,$2,$3,1,$4,$4)`,
        [teaOptions, org, tea, user]
      );
      await client.query(
        `INSERT INTO restaurant_product_variants(id,organization_id,option_set_id,product_id,name,price,sort_order)
         VALUES($1,$2,$3,$4,'Half',70,1),($5,$2,$3,$4,'Full',120,2)`,
        [teaHalf, org, teaOptions, tea, teaFull]
      );
      await client.query(
        `INSERT INTO restaurant_product_addon_groups(id,organization_id,option_set_id,product_id,name,min_selections,max_selections,sort_order)
         VALUES($1,$2,$3,$4,'Extras',0,2,1)`,
        [teaExtras, org, teaOptions, tea]
      );
      await client.query(
        `INSERT INTO restaurant_product_addons(id,organization_id,addon_group_id,product_id,name,price,sort_order)
         VALUES($1,$2,$3,$4,'Extra milk',10,1),($5,$2,$3,$4,'Extra sugar',5,2)`,
        [extraMilk, org, teaExtras, tea, extraSugar]
      );
      await client.query(
        "INSERT INTO customers(id,organization_id,name,phone,email,notes) VALUES " +
        "($1,$2,'Demo Customer One','9000000001','customer.one@example.test','Seeded local test record')," +
        "($3,$2,'Demo Customer Two','9000000002','customer.two@example.test','Seeded local test record')",
        [customer1, org, customer2]
      );
      await client.query(
        "INSERT INTO suppliers(id,organization_id,name,phone,email,notes) VALUES " +
        "($1,$2,'Demo Supplier One','9000000011','supplier.one@example.test','Seeded local test record')," +
        "($3,$2,'Demo Supplier Two','9000000012','supplier.two@example.test','Seeded local test record')",
        [supplier1, org, supplier2]
      );
      await client.query(
        "INSERT INTO suppliers_purchases(id,organization_id,store_id,supplier_id,purchase_number,status,currency_code,subtotal,tax_total,total,paid_total,created_by) VALUES($1,$2,$3,$4,'PUR-LOCAL-0001','received','INR',250,0,250,0,$5)",
        [purchase, org, store, supplier1, user]
      );
      await client.query(
        "INSERT INTO purchase_items(purchase_id,product_id,quantity,unit_cost,tax_amount,line_total) VALUES($1,$2,10,25,0,250)",
        [purchase, rice]
      );
      await client.query(
        "INSERT INTO invoices(id,organization_id,store_id,customer_id,invoice_number,status,invoice_type,currency_code,subtotal,discount_total,taxable_total,tax_total,grand_total,paid_total,tax_snapshot,buyer_snapshot,seller_snapshot,created_by) " +
        "VALUES($1,$2,$3,$4,'INV-LOCAL-0001','paid','tax_invoice','INR',120,0,120,0,120,120,'{}'::jsonb,$5::jsonb,$6::jsonb,$7)",
        [
          invoice, org, store, customer1,
          JSON.stringify({ name: "Demo Customer One", email: "customer.one@example.test" }),
          JSON.stringify({ name: "Puravigal Local Test", country_code: "IN", currency_code: "INR" }),
          user
        ]
      );
      await client.query(
        "INSERT INTO invoice_items(invoice_id,product_id,description,quantity,unit_price,discount_amount,taxable_amount,tax_rate,tax_amount,line_total) VALUES($1,$2,'Demo Rice 1 kg',2,60,0,120,0,0,120)",
        [invoice, rice]
      );
      await client.query(
        "INSERT INTO payments(organization_id,invoice_id,method,amount,currency_code,status,reference,created_by) VALUES($1,$2,'cash',120,'INR','paid','LOCAL-TEST-PAYMENT-001',$3)",
        [org, invoice, user]
      );
      await client.query(
        "INSERT INTO stock_balances(organization_id,store_id,product_id,quantity) VALUES($1,$2,$3,28),($1,$2,$4,15),($1,$2,$5,12)",
        [org, store, rice, tea, soap]
      );
      await client.query(
        "INSERT INTO stock_movements(organization_id,store_id,product_id,movement_type,quantity,unit_cost,reference_type,reference_id,reason,created_by) VALUES " +
        "($1,$2,$3,'opening',20,25,'opening',NULL,'Local demo opening balance',$6)," +
        "($1,$2,$3,'purchase',10,25,'purchase',$7,'Local demo purchase',$6)," +
        "($1,$2,$3,'sale',-2,25,'invoice',$8,'Local demo sale',$6)," +
        "($1,$2,$4,'opening',15,80,'opening',NULL,'Local demo opening balance',$6)," +
        "($1,$2,$5,'opening',12,18,'opening',NULL,'Local demo opening balance',$6)",
        [org, store, rice, tea, soap, user, purchase, invoice]
      );

      const refreshToken = crypto.randomBytes(48).toString("base64url");
      const refreshHash = crypto.createHash("sha256").update(refreshToken).digest("hex");
      const expiresAt = new Date(Date.now() + 30 * 86400000);
      const session = await client.query(
        "INSERT INTO sessions(user_id,token_hash,expires_at) VALUES($1,$2,$3) RETURNING id",
        [user, refreshHash, expiresAt]
      );
      const accessToken = jwt.sign(
        { sub: user, email: "owner@puravigal.local", orgId: org, role: "owner", sid: session.rows[0].id, authProvider: "puravigal-accounts" },
        config.secret,
        { expiresIn: "15m", issuer: "puravigal-pos" }
      );

      await client.query("COMMIT");
      console.log("Local test owner seeded: owner@puravigal.local (no password). Use only with this local database.");
      console.log(
        "localStorage.setItem(\"puravi_access\", " + JSON.stringify(accessToken) + ");" +
        "localStorage.setItem(\"puravi_refresh\", " + JSON.stringify(refreshToken) + ");location.reload();"
      );
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Local seed failed: " + error.message);
  process.exitCode = 1;
});
