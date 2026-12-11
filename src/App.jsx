
import React,{useEffect,useMemo,useRef,useState} from "react";
import {api,isApiConfigured,getAccessToken,saveSession,clearSession} from "./api";
import { normalizeBusinessMode, getVisibleModules } from "./business-mode";
import "./styles.css";

const KEY="puravi_pos_v3";
function centralLogoutMarker(){
 const match=document.cookie.match(/(?:^|;\s*)pv_central_logout=([^;]+)/);
 return match?decodeURIComponent(match[1]):"";
}
const seed={products:[
 {id:"demo-1",name:"Sample Product",sku:"SKU-001",barcode:"890000000001",selling_price:100,purchase_price:60,stock:25,min_stock:5,tax_rate:5,category:"General"}
],customers:[],suppliers:[],sales:[],purchases:[],returns:[],movements:[],settings:{name:"Puravigal POS Demo",country_code:"IN",currency_code:"INR",timezone:"Asia/Kolkata",tax_mode:"exclusive",gst_enabled:false,tax_registration_number:"",invoice_prefix:"INV",negative_stock_allowed:false},user:{display_name:"Demo Owner",email:"demo@puravigal.com",role:"owner"}};

function load(){try{return {...seed,...JSON.parse(localStorage.getItem(KEY)||"{}")};}catch{return seed;}}
function save(data){localStorage.setItem(KEY,JSON.stringify(data));}
function notifyUser(message,type="success"){if(typeof window!=="undefined"&&message)window.dispatchEvent(new CustomEvent("pos:notification",{detail:{message:String(message),type}}));}
function uid(){return crypto.randomUUID ? crypto.randomUUID() : String(Date.now())+Math.random();}
function money(value,currency="INR"){try{return new Intl.NumberFormat(undefined,{style:"currency",currency:currency||"INR",maximumFractionDigits:2}).format(Number(value||0));}catch{return String(value||0);}}
function today(){return new Date().toISOString().slice(0,10);}
function Field({label,children,...props}){return <label className="field"><span>{label}</span>{children||<input {...props}/>}</label>}
function Empty({title="Nothing here yet",text="Add your first record to get started."}){return <div className="empty"><strong>{title}</strong><small>{text}</small></div>}
function Modal({title,onClose,children,className=""}){return <div className="modal-backdrop" onMouseDown={onClose}><div className={"modal"+(className?" "+className:"")} onMouseDown={e=>e.stopPropagation()}><div className="modal-head"><h3>{title}</h3><button className="icon-button" onClick={onClose}>×</button></div>{children}</div></div>}
function Stat({label,value,sub}){return <div className="stat-card"><span>{label}</span><strong>{value}</strong><small>{sub}</small></div>}

function NavIcon({name}){
 const common={width:18,height:18,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:1.8,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":true};
 const paths={
 dashboard:<><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="4" rx="1.5"/><rect x="14" y="10" width="7" height="11" rx="1.5"/><rect x="3" y="13" width="7" height="8" rx="1.5"/></>,
 billing:<><rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h4"/></>,
 products:<><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></>,
 inventory:<><path d="m12 3 9 5v8l-9 5-9-5V8l9-5Z"/><path d="m3.5 8.2 8.5 4.9 8.5-4.9M12 13v8"/></>,
 purchases:<><path d="M4 19 19 4M9 4h10v10"/></>,
 customers:<><path d="M16 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M20 8v6M17 11h6"/></>,
 suppliers:<><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V4h8v3M3 12h18M10 12v2h4v-2"/></>,
 reports:<><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></>,
 returns:<><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/></>,
 settings:<><circle cx="12" cy="12" r="3"/><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.6.9l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.6-.9l-1.7.7-1.4-2.4 1.4-1.1a7 7 0 0 1 0-1.9l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.6-.9l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.6.9l1.7-.7 1.4 2.4-1.4 1.1a7 7 0 0 1 0 1.9Z"/></>
 ,
 tables:<><path d="M3 5h18v4H3zM5 9v10M19 9v10M3 19h18M9 9v10M15 9v10"/></>,
 kitchen:<><path d="M4 3v7a3 3 0 0 0 6 0V3M7 3v18M16 3v18M16 3c3 2 4 5 4 8h-4"/></>
 };
 return <svg {...common}>{paths[name]||paths.dashboard}</svg>;
}


const modules=[
 {id:"dashboard",label:"Dashboard",icon:"dashboard"},
 {id:"billing",label:"Billing",icon:"billing"},
 {id:"products",label:"Products",icon:"products"},
 {id:"inventory",label:"Inventory",icon:"inventory"},
 {id:"purchases",label:"Purchases",icon:"purchases"},
 {id:"customers",label:"Customers",icon:"customers"},
 {id:"suppliers",label:"Suppliers",icon:"suppliers"},
 {id:"reports",label:"Reports",icon:"reports"},
 {id:"returns",label:"Returns",icon:"returns"},
 {id:"settings",label:"Settings",icon:"settings"},
 {id:"tables",label:"Tables",icon:"tables"},
 {id:"orders",label:"Takeaway & delivery",icon:"tables"},
 {id:"kitchen",label:"Kitchen",icon:"kitchen"},
 {id:"token-display",label:"Token display",icon:"kitchen"},
 {id:"reservations",label:"Reservations",icon:"calendar"},
 {id:"restaurant-inventory",label:"Recipes & raw materials",icon:"inventory"},
 {id:"menu",label:"Menu options",icon:"products"},
 {id:"restaurant-reports",label:"Restaurant reports",icon:"reports"}
];

function Dashboard({data,settings,onGo,apiMode,currentUser}){
 const [selectedInvoice,setSelectedInvoice]=useState(null),[hoveredDay,setHoveredDay]=useState(null),[now,setNow]=useState(()=>new Date());
 useEffect(()=>{const timer=setInterval(()=>setNow(new Date()),60000);return ()=>clearInterval(timer);},[]);
 const displayName=String(currentUser?.display_name||"").trim().split(/\s+/)[0];
 const timezone=settings.timezone||undefined;
 let hour=now.getHours();
 try{hour=Number(new Intl.DateTimeFormat("en-US",{hour:"2-digit",hourCycle:"h23",timeZone:timezone}).format(now));}catch{}
 const greeting=hour>=5&&hour<12?"Good morning":hour>=12&&hour<17?"Good afternoon":hour>=17&&hour<22?"Good evening":"Working late";
 const greetingCopy=hour>=5&&hour<12?"A fresh start. Here’s your store at a glance.":hour>=12&&hour<17?"Here’s how your store is performing today.":hour>=17&&hour<22?"Review today’s progress and plan a stronger tomorrow.":"Your store snapshot is ready whenever you need it.";
 const dateLabel=now.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",timeZone:timezone});
 const total=data.sales.reduce((s,x)=>s+Number(x.total||x.grand_total||0),0),bills=data.sales.length,low=data.products.filter(x=>Number(x.stock)<=Number(x.min_stock)).length;
 const recent=data.sales.slice(-6).reverse();
 const days=Array.from({length:7},(_,i)=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-(6-i));const key=d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0");return {key,label:d.toLocaleDateString(undefined,{weekday:"short"}),value:data.sales.filter(x=>{const raw=x.createdAt||x.created_at||"";const parsed=new Date(raw);const saleKey=Number.isNaN(parsed.getTime())?String(raw).slice(0,10):parsed.getFullYear()+"-"+String(parsed.getMonth()+1).padStart(2,"0")+"-"+String(parsed.getDate()).padStart(2,"0");return saleKey===key;}).reduce((sum,x)=>sum+Number(x.grand_total??x.total??0),0)};});
 const hasSales=days.some(d=>d.value>0),chartValues=hasSales?days.map(d=>d.value):[3100,4800,3900,5200,6100,7400,0],max=Math.max(...chartValues,1);
 const chartPoints=days.map((d,i)=>({ ...d,value:chartValues[i],x:28+i*67,y:145-(chartValues[i]/max)*105 }));
 return <div className="page"><div className="page-head"><div><p className="eyebrow">{dateLabel} · OVERVIEW</p><h2>{greeting}{displayName?", "+displayName:""}.</h2><p>{greetingCopy}</p></div><div className="head-actions"><button className="secondary" onClick={()=>onGo("products")}>Manage Products</button><button className="primary" onClick={()=>onGo("billing")}>+ New Bill</button></div></div><div className="stats-grid"><Stat label="Today’s sales" value={money(days[6].value,settings.currency_code)} sub={data.sales.filter(x=>{const parsed=new Date(x.createdAt||x.created_at||"");return !Number.isNaN(parsed.getTime())&&parsed.getFullYear()+"-"+String(parsed.getMonth()+1).padStart(2,"0")+"-"+String(parsed.getDate()).padStart(2,"0")===days[6].key;}).length+" bills today"}/><Stat label="Products" value={data.products.length} sub={low+" need attention"}/><Stat label="Customers" value={data.customers.length} sub="Profiles"/><Stat label="Outstanding" value={money(data.sales.reduce((s,x)=>s+Math.max(0,Number(x.grand_total??x.total??0)-Number(x.paid_total??x.paid??x.payment_amount??0)),0),settings.currency_code)} sub="Unpaid balance"/></div><div className="dashboard-grid dashboard-primary-grid"><section className="card sales-chart-card"><div className="section-title"><div><h3>Sales overview</h3><small>Last 7 days · {settings.currency_code}</small></div><button onClick={()=>onGo("reports")}>View reports</button></div><div className="chart-total"><strong>{hasSales?money(days.reduce((s,d)=>s+d.value,0),settings.currency_code):"Sample trend"}</strong><small>{hasSales?"Sales in the last 7 days":"Illustrative sample only · real sales appear after billing"}</small></div><div className="sales-chart"><svg viewBox="0 0 470 185" role="img" aria-label="Sales chart for the last seven days"><line x1="18" y1="145" x2="458" y2="145" className="chart-axis"/><line x1="18" y1="92" x2="458" y2="92" className="chart-gridline"/><line x1="18" y1="39" x2="458" y2="39" className="chart-gridline"/>{chartPoints.map((d,i)=>{const barY=Math.max(35,d.y),tipX=Math.max(2,Math.min(368,d.x-33)),tipY=Math.max(2,barY-31);return <g key={d.key} className="chart-point" onMouseEnter={()=>setHoveredDay(d.key)} onMouseLeave={()=>setHoveredDay(null)} onFocus={()=>setHoveredDay(d.key)} onBlur={()=>setHoveredDay(null)} tabIndex="0" role="img" aria-label={d.label+" "+d.key+" sales "+money(d.value,settings.currency_code)}><rect x={d.x-5} y="30" width="44" height="120" fill="transparent" className="chart-hit-area"/><rect x={d.x} y={barY} width="34" height={Math.max(3,145-barY)} rx="5" className={i===6?"chart-bar chart-bar-today":"chart-bar"}/>{hoveredDay===d.key&&<g className="chart-tooltip" pointerEvents="none"><rect x={tipX} y={tipY} width="100" height="25" rx="6" className="chart-tooltip-bg"/><text x={tipX+50} y={tipY+16} textAnchor="middle" className="chart-tooltip-text">{money(d.value,settings.currency_code)}</text></g>}<text x={d.x+17} y="168" textAnchor="middle" className="chart-label">{d.label}</text></g>})}</svg></div></section><section className="card quick-bill-card"><div className="section-title"><div><h3>Quick actions</h3><small>Common tasks for your store</small></div></div><button className="quick-action" onClick={()=>onGo("billing")}><span className="quick-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M5 4h14M5 8h14M5 8l9 12M5 8h5a4 4 0 0 0 0-8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/><path d="M5 20h6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"/></svg></span><span><strong>Create a new bill</strong><small>Scan products and collect payment</small></span><b>→</b></button><button className="quick-action" onClick={()=>onGo("products")}><span className="quick-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/><path d="M4.5 7.8 12 12l7.5-4.2M12 12v8.5" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/></svg></span><span><strong>Add a product</strong><small>Set price, tax and opening stock</small></span><b>→</b></button><button className="quick-action" onClick={()=>onGo("inventory")}><span className="quick-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5v-9Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/><path d="M3.5 7.8 12 12l8.5-4.2M12 12v8.5" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"/><path d="M7.5 5.2 16 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/></svg></span><span><strong>Adjust inventory</strong><small>Record stock changes with a reason</small></span><b>→</b></button><button className="quick-action" onClick={()=>onGo("reports")}><span className="quick-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none"><path d="M4 20V12M10 20V5M16 20v-8M22 20H2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/><path d="m3 8 6-4 6 5 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg></span><span><strong>Review reports</strong><small>Sales and payment summary</small></span><b>→</b></button></section></div><div className="dashboard-grid"><section className="card"><div className="section-title"><div><h3>Recent sales</h3><small>Latest completed transactions</small></div><button onClick={()=>onGo("reports")}>View reports</button></div>{recent.length?recent.map(x=><button type="button" className="list-row recent-sale-button" key={x.id} onClick={()=>setSelectedInvoice(x)} aria-label={"View invoice "+(x.invoice||x.invoice_number)}><div><strong>{x.invoice||x.invoice_number}</strong><small>{x.method||x.payment_method||"cash"} · {new Date(x.createdAt||x.created_at).toLocaleString()}</small></div><b>{money(x.total||x.grand_total,settings.currency_code)}</b><span className="recent-sale-open">View bill ↗</span></button>):<Empty title="No sales yet" text="Your first completed bill will appear here."/>}</section><section className="card"><div className="section-title"><div><h3>Stock health</h3><small>Items requiring attention</small></div><button onClick={()=>onGo("inventory")}>Inventory</button></div>{data.products.filter(x=>Number(x.stock)<=Number(x.min_stock)).slice(0,8).map(x=><div className="list-row" key={x.id}><div><strong>{x.name}</strong><small>{x.sku||"No SKU"}</small></div><span className={Number(x.stock)<=0?"danger":"warning"}>{Number(x.stock)<=0?"Out of stock":x.stock+" left"}</span></div>)}{!low&&<Empty title="Stock looks healthy" text="No low-stock items right now."/>}</section></div>{selectedInvoice&&<InvoiceRecordViewer record={selectedInvoice} settings={settings} apiMode={apiMode} onClose={()=>setSelectedInvoice(null)}/>}</div>
}

function InvoicePreview({sale,settings,onClose}){
 const [paperWidth,setPaperWidth]=useState(sale?.paper_width||"58mm");
 const printInvoice=()=>{if(!sale?.restaurantReceipt){window.print();return;}document.body.classList.add("restaurant-invoice-printing");document.body.classList.toggle("restaurant-invoice-print-80",paperWidth==="80mm");window.addEventListener("afterprint",()=>document.body.classList.remove("restaurant-invoice-printing","restaurant-invoice-print-80"),{once:true});window.print();};
 if(!sale)return null;
 const lines=sale.cart||sale.items||[];
 const subtotal=Number(sale.subtotal??lines.reduce((s,x)=>s+Number(x.price??x.unit_price??0)*Number(x.qty??x.quantity??0),0));
 const total=Number(sale.total??sale.grand_total??sale.total_amount??0);
 const discount=Number(sale.discount??sale.discount_total??0),tax=Number(sale.tax??sale.tax_total??0),showTax=Boolean(sale.gstEnabled??sale.tax_snapshot?.gst_enabled??settings.gst_enabled);
 return <div className="modal-backdrop invoice-backdrop" onMouseDown={onClose}><div className="modal invoice-modal" onMouseDown={e=>e.stopPropagation()}><div className="modal-head no-print"><div><h3>Bill completed</h3><small>Your invoice is ready to print.</small></div><button className="icon-button" onClick={onClose}>×</button></div><div className="invoice-paper" id="invoice-paper"><div className="invoice-brand"><div className="logo">P</div><div><h2>{settings.name||"Puravigal POS"}</h2><small>Sales invoice</small></div><span className="invoice-tax-badge">INVOICE</span></div><div className="invoice-meta"><div><small>Invoice number</small><strong>{sale.invoice||sale.invoice_number||"—"}</strong></div><div><small>Date</small><strong>{new Date(sale.createdAt||sale.created_at||Date.now()).toLocaleString()}</strong></div></div><div className="invoice-customer"><small>Bill to</small><strong>{sale.customer_name||sale.customer||"Walk-in customer"}</strong></div><table className="invoice-table"><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th className="align-right">Amount</th></tr></thead><tbody>{lines.map((x,i)=><tr key={x.id||x.product_id||i}><td>{x.name||x.product_name||"Product"}</td><td>{x.qty??x.quantity??1}</td><td>{money(x.price??x.unit_price??0,settings.currency_code)}</td><td className="align-right">{money(Number(x.price??x.unit_price??0)*Number(x.qty??x.quantity??1),settings.currency_code)}</td></tr>)}</tbody></table><div className="invoice-totals"><div><span>Subtotal</span><b>{money(subtotal,settings.currency_code)}</b></div>{discount>0&&<div><span>Discount</span><b>−{money(discount,settings.currency_code)}</b></div>}{sale.restaurant_discount_reason&&<div><span>Discount reason</span><b>{sale.restaurant_discount_reason}</b></div>}{showTax&&<div><span>{String(sale.taxMode||sale.tax_snapshot?.tax_mode||settings.tax_mode||"exclusive")==="inclusive"?"GST (included)":"GST"}</span><b>{money(tax,settings.currency_code)}</b></div>}<div className="invoice-grand-total"><span>Total</span><strong>{money(total,settings.currency_code)}</strong></div><div><span>Payment method</span><b>{String(sale.method||sale.payment_method||"cash").toUpperCase()}</b></div><div><span>Paid</span><b>{money(sale.paid??sale.payment_amount??total,settings.currency_code)}</b></div>{(sale.payment_breakdown||[]).map((payment,index)=><div key={payment.method||index}><span>{String(payment.method||"other").toUpperCase()} payments ({payment.count||1})</span><b>{money(payment.amount,settings.currency_code)}</b></div>)}</div><p className="invoice-thanks">Thank you for your business.</p></div><div className="invoice-actions no-print">{sale.restaurantReceipt&&<label>Paper width <select value={paperWidth} onChange={e=>setPaperWidth(e.target.value)}><option value="58mm">58mm</option><option value="80mm">80mm</option></select></label>}<button className="secondary" onClick={onClose}>Close</button><button className="primary" onClick={printInvoice}>Print bill</button></div></div></div>
}

function InvoiceRecordViewer({record,settings,apiMode,onClose}){
 const [sale,setSale]=useState(record),[busy,setBusy]=useState(false),[error,setError]=useState("");
 useEffect(()=>{let cancelled=false;(async()=>{if(!record)return;if(!apiMode){setSale(record);return;}setBusy(true);setError("");try{const r=await api.invoice(record.id);if(cancelled)return;const inv=r.invoice||record;const payments=r.payments||[];setSale({...inv,invoice:inv.invoice_number||record.invoice||record.invoice_number,createdAt:inv.created_at||record.created_at,customer:inv.customer_name||record.customer_name||"Walk-in customer",customer_name:inv.customer_name||record.customer_name||"Walk-in customer",subtotal:Number(inv.subtotal||0),discount:Number(inv.discount_total||0),tax:Number(inv.tax_total||0),total:Number(inv.grand_total??inv.total_amount??record.grand_total??0),paid:Number(inv.paid_total??payments.reduce((n,p)=>n+Number(p.amount||0),0)),method:payments[0]?.method||inv.payment_method||"cash",cart:(r.items||[]).map(x=>({id:x.product_id||x.id,name:x.description||x.product_name||"Product",qty:Number(x.quantity||1),price:Number(x.unit_price||0),tax_rate:Number(x.tax_rate||0)}))});}catch(e){if(!cancelled)setError(e.message||"Unable to load invoice details.");}finally{if(!cancelled)setBusy(false)}})();return()=>{cancelled=true}},[record?.id,apiMode]);
 if(busy)return <div className="modal-backdrop invoice-backdrop"><div className="modal invoice-modal"><div className="loading-screen"><div className="spinner"/><strong>Loading invoice…</strong></div></div></div>;
 if(error)return <div className="modal-backdrop invoice-backdrop" onMouseDown={onClose}><div className="modal invoice-modal" onMouseDown={e=>e.stopPropagation()}><div className="modal-head"><h3>Unable to open invoice</h3><button className="icon-button" onClick={onClose}>×</button></div><div className="alert">{error}</div><button className="secondary" onClick={onClose}>Close</button></div></div>;
 return <InvoicePreview sale={sale} settings={settings} onClose={onClose}/>;
}

function Billing({data,setData,settings,apiMode}){
 const [q,setQ]=useState(""),[cart,setCart]=useState([]),[discount,setDiscount]=useState(0),[method,setMethod]=useState("cash"),[paid,setPaid]=useState(""),[customer,setCustomer]=useState(""),[busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[lastInvoice,setLastInvoice]=useState(null),[invoiceOpen,setInvoiceOpen]=useState(false),[showCustomerForm,setShowCustomerForm]=useState(false),[customerForm,setCustomerForm]=useState({name:"",phone:"",email:""}),[savingCustomer,setSavingCustomer]=useState(false),[serverTaxProfile,setServerTaxProfile]=useState(null);
 useEffect(()=>{let cancelled=false;if(apiMode){api.businessProfile().then(profile=>{if(!cancelled)setServerTaxProfile(profile)}).catch(()=>{});}return()=>{cancelled=true};},[apiMode]);
 const found=data.products.filter(p=>p.name.toLowerCase().includes(q.toLowerCase())||(p.sku||"").toLowerCase().includes(q.toLowerCase())||(p.barcode||"").includes(q)).slice(0,12);
 // Prefer the persisted business profile in cloud mode so Billing never uses a stale GST toggle.
 const settingsGstEnabled=settings.gst_enabled===true||settings.gst_enabled==="true"||settings.gst_enabled===1;
 const profileGstEnabled=serverTaxProfile?.gst_enabled===true||serverTaxProfile?.gst_enabled==="true"||serverTaxProfile?.gst_enabled===1;
 const gstEnabled=settingsGstEnabled||profileGstEnabled;
 const subtotal=cart.reduce((s,x)=>s+x.price*x.qty,0),discountTotal=Math.min(Number(discount)||0,subtotal),taxable=Math.max(0,subtotal-discountTotal);
 const inclusiveTax=String(settings.tax_mode||"exclusive")==="inclusive";
 const tax=gstEnabled&&subtotal>0?cart.reduce((sum,x)=>{const lineGross=x.price*x.qty;const lineDiscount=subtotal>0?discountTotal*(lineGross/subtotal):0;const lineBase=Math.max(0,lineGross-lineDiscount);const configuredRate=Number(x.tax_rate??x.tax??0);const rate=configuredRate>0?configuredRate:5;return sum+(inclusiveTax?(rate>0?lineBase*rate/(100+rate):0):lineBase*rate/100);},0):0;
 const total=Math.max(0,inclusiveTax?taxable:taxable+tax);
 const add=p=>setCart(c=>{const old=c.find(x=>x.id===p.id);return old?c.map(x=>x.id===p.id?{...x,qty:Math.min(x.qty+1,Number(p.stock)||999999)}:x):[...c,{...p,price:Number(p.selling_price??p.price),qty:1}]});
 const finish=async()=>{if(!cart.length)return setNotice("Add at least one item.");if(cart.some(x=>Number(x.stock)<x.qty))return setNotice("One or more items do not have enough stock.");if(Number(paid||total)<total)return setNotice("Payment received is less than the total.");setBusy(true);setNotice("");try{
    const cartSnapshot=cart.map(x=>({...x}));
    let sale;
    if(apiMode){const r=await api.sales({customer_id:customer||undefined,currency_code:settings.currency_code,discount_total:Number(discount)||0,payment_method:method,payment_amount:Number(paid||total),items:cart.map(x=>({product_id:x.id,quantity:x.qty,unit_price:x.price,discount_amount:0})),idempotency_key:uid()});sale={id:r.invoice.id,invoice:r.invoice.invoice_number,createdAt:r.invoice.created_at||new Date().toISOString(),cart:cartSnapshot,subtotal,discount:Number(r.invoice.discount_total??discountTotal),tax:Number(r.invoice.tax_total??tax),gstEnabled:Boolean(r.invoice.tax_snapshot?.gst_enabled??gstEnabled),taxMode:settings.tax_mode||"exclusive",total:Number(r.invoice.grand_total??r.invoice.total_amount??total),paid:Number(r.invoice.paid_total??(paid||total)),method,customer:customer?(data.customers.find(x=>x.id===customer)?.name||"Customer"):"Walk-in customer"};const [p,inv]=await Promise.all([api.products(),api.invoices()]);setData(d=>({...d,products:p.items,sales:inv.items}));}
    else{const inv=""+settings.invoice_prefix+"-"+String(data.sales.length+1).padStart(6,"0");sale={id:uid(),invoice:inv,createdAt:new Date().toISOString(),cart:cartSnapshot,subtotal,discount:discountTotal,tax,gstEnabled,taxMode:settings.tax_mode||"exclusive",total,paid:Number(paid||total),method,customer:customer||"Walk-in customer"};setData(d=>({...d,sales:[...d.sales,sale],products:d.products.map(p=>{const l=cart.find(x=>x.id===p.id);return l?{...p,stock:Number(p.stock)-l.qty}:p}),movements:[...d.movements,...cart.map(x=>({id:uid(),product_id:x.id,product_name:x.name,type:"sale",quantity:-x.qty,reason:"Sale "+inv,created_at:new Date().toISOString()}))]}));}
    setLastInvoice(sale);setInvoiceOpen(true);setNotice("Sale "+sale.invoice+" completed. Bill is ready to print.");notifyUser("Bill saved successfully · "+sale.invoice);setCart([]);setPaid("");setDiscount("");setCustomer("");
  }catch(e){setNotice(e.message)}finally{setBusy(false)}};
 return <div className="page"><div className="page-head"><div><p className="eyebrow">POINT OF SALE</p><h2>Fast billing</h2><p>Search, scan, collect payment and finish the bill in seconds.</p></div></div><div className="pos-layout"><section className="card"><div className="toolbar"><div><h3>Products</h3><small>Search by name, SKU or barcode</small></div><input className="searchbox" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search / scan barcode"/></div><div className="product-grid">{found.map(p=><button className="product-tile" key={p.id} onClick={()=>add(p)} disabled={Number(p.stock)<=0}><strong>{p.name}</strong><small>{p.sku||"No SKU"} · Stock {p.stock}</small><b>{money(p.selling_price??p.price,settings.currency_code)}</b></button>)}</div>{!found.length&&<Empty title="No matching products" text="Create a product first, then it will appear here."/>}<div className="cart-list">{cart.map(x=><div className="cart-row" key={x.id}><div><strong>{x.name}</strong><small>{money(x.price,settings.currency_code)} × {x.qty}</small></div><div className="qty"><button type="button" className="qty-control-btn" aria-label={"Decrease "+x.name+" quantity"} onClick={()=>setCart(c=>c.map(i=>i.id===x.id?{...i,qty:Math.max(1,i.qty-1)}:i))}>−</button><b>{x.qty}</b><button type="button" className="qty-control-btn" aria-label={"Increase "+x.name+" quantity"} onClick={()=>setCart(c=>c.map(i=>i.id===x.id?{...i,qty:Math.min(i.qty+1,Number(i.stock)||999999)}:i))}>+</button></div><strong>{money(x.price*x.qty,settings.currency_code)}</strong></div>)}</div></section><aside className="card checkout"><h3>Bill summary</h3><div className="billing-customer-field"><label className="field-label" htmlFor="billing-customer">Customer (optional)</label><div className="billing-customer-controls"><select id="billing-customer" className="field-input" value={customer} onChange={e=>setCustomer(e.target.value)}><option value="">Walk-in customer</option>{data.customers.map(x=><option key={x.id} value={x.id}>{x.name}{x.phone?" · "+x.phone:""}{x.email?" · "+x.email:""}</option>)}</select><button type="button" className="secondary" onClick={()=>{setCustomerForm({name:"",phone:"",email:""});setShowCustomerForm(true);}}>+ Add</button></div></div><Field label="Discount" type="number" min="0" value={discount} onChange={e=>setDiscount(e.target.value)}/><div className="totals"><span>Subtotal <b>{money(subtotal,settings.currency_code)}</b></span><span>Discount <b>−{money(discountTotal,settings.currency_code)}</b></span>{gstEnabled&&<span>{inclusiveTax?"GST (included)":"GST"} <b>{money(tax,settings.currency_code)}</b></span>}<strong>Total <b>{money(total,settings.currency_code)}</b></strong></div>{gstEnabled&&cart.length>0&&cart.every(x=>Number(x.tax_rate??x.tax??0)<=0)&&<p className="gst-helper">GST is enabled, but these products have a 0% tax rate. Set each product’s tax rate in Products to calculate GST on this bill.</p>}<div className="pay-methods">{["cash","upi","card","bank","other"].map(x=><button key={x} className={method===x?"chosen":""} onClick={()=>setMethod(x)}>{x.toUpperCase()}</button>)}</div><Field label="Amount received" type="number" min="0" value={paid} onChange={e=>setPaid(e.target.value)} placeholder={String(total)}/>{notice&&<div className="alert">{notice}</div>}<button className="primary wide" disabled={busy||!cart.length} onClick={finish}>{busy?"Processing…":"Complete Sale · "+money(total,settings.currency_code)}</button>{lastInvoice&&<button className="secondary wide" onClick={()=>setInvoiceOpen(true)}>View / Print last bill</button>}</aside></div>{invoiceOpen&&lastInvoice&&<InvoicePreview sale={lastInvoice} settings={settings} onClose={()=>setInvoiceOpen(false)}/>}{showCustomerForm&&<Modal title="Add customer" onClose={()=>setShowCustomerForm(false)}><form className="form-card" onSubmit={async e=>{e.preventDefault();if(savingCustomer)return;if(!customerForm.name.trim()||!customerForm.email.trim()){setNotice("Customer name and email are required.");return;}setSavingCustomer(true);setNotice("");try{const payload={name:customerForm.name.trim(),phone:customerForm.phone.trim()||null,email:customerForm.email.trim().toLowerCase(),tax_id:null};let created;if(apiMode){created=await api.createCustomer(payload);const r=await api.customers();setData(d=>({...d,customers:r.items}));}else{created={...payload,id:uid(),created_at:new Date().toISOString()};setData(d=>({...d,customers:[...d.customers,created]}));}setCustomer(created.id);setShowCustomerForm(false);setNotice("Customer added and selected for this bill.");notifyUser("Customer added successfully.");}catch(err){setNotice(err.message||"Unable to add customer.");}finally{setSavingCustomer(false)}}}><p className="muted-copy">Add a customer without leaving Billing. Email must be unique.</p><div className="form-grid"><Field label="Name" required value={customerForm.name} onChange={e=>setCustomerForm({...customerForm,name:e.target.value})}/><Field label="Phone" type="tel" value={customerForm.phone} onChange={e=>setCustomerForm({...customerForm,phone:e.target.value})}/><Field label="Email" type="email" required value={customerForm.email} onChange={e=>setCustomerForm({...customerForm,email:e.target.value})}/></div><div className="modal-form-actions"><button type="button" className="secondary" onClick={()=>setShowCustomerForm(false)}>Cancel</button><button className="primary" disabled={savingCustomer}>{savingCustomer?"Saving…":"Save & Select"}</button></div></form></Modal>}</div>
}

function Products({data,setData,settings,apiMode}){
 const [form,setForm]=useState({name:"",sku:"",barcode:"",selling_price:"",purchase_price:"",stock:"",min_stock:"5",tax_rate:"5",category:"General"}),[q,setQ]=useState(""),[editing,setEditing]=useState(null),[notice,setNotice]=useState("");
 const list=data.products.filter(p=>(p.name+" "+(p.sku||"")+" "+(p.barcode||"")).toLowerCase().includes(q.toLowerCase()));
 const save=async e=>{e.preventDefault();if(!form.name||form.selling_price==="")return setNotice("Product name and selling price are required.");try{if(apiMode){let created;if(editing){await api.updateProduct(editing,{name:form.name,sku:form.sku||null,barcode:form.barcode||null,selling_price:Number(form.selling_price),purchase_price:Number(form.purchase_price||0),min_stock:Number(form.min_stock||0),tax_rate:Number(form.tax_rate||0),currency_code:settings.currency_code});}else{created=await api.createProduct({name:form.name,sku:form.sku||null,barcode:form.barcode||null,selling_price:Number(form.selling_price),purchase_price:Number(form.purchase_price||0),min_stock:Number(form.min_stock||0),tax_rate:Number(form.tax_rate||0),currency_code:settings.currency_code});const openingStock=Number(form.stock||0);if(openingStock>0){try{await api.adjustStock({product_id:created.id,quantity:openingStock,reason:"Opening stock when product was created",idempotency_key:"opening-stock-"+created.id});}catch(stockError){const refreshed=await api.products();setData(d=>({...d,products:refreshed.items}));setNotice("Product was created, but opening stock could not be added: "+stockError.message);return;}}}const r=await api.products();setData(d=>({...d,products:r.items}));}else{const p={...form,id:editing||uid(),selling_price:Number(form.selling_price),purchase_price:Number(form.purchase_price||0),stock:Number(form.stock||0),min_stock:Number(form.min_stock||0),tax_rate:Number(form.tax_rate||0)};setData(d=>({...d,products:editing?d.products.map(x=>x.id===editing?p:x):[...d.products,p]}));}setForm({name:"",sku:"",barcode:"",selling_price:"",purchase_price:"",stock:"",min_stock:"5",tax_rate:"5",category:"General"});setEditing(null);setNotice("Product saved"+(Number(form.stock||0)>0?" with opening stock.":"."));notifyUser(editing?"Product updated successfully.":"Product saved successfully.");}catch(e){setNotice(e.message)}};
 const remove=async id=>{if(!confirm("Archive this product?"))return;try{if(apiMode){await api.deleteProduct(id);setData(d=>({...d,products:d.products.filter(x=>x.id!==id)}));}else setData(d=>({...d,products:d.products.filter(x=>x.id!==id)}));}catch(e){setNotice(e.message)}};
 const importProducts=async rows=>{
  let count=0;const errors=[];
  for(let i=0;i<rows.length;i++){const row=rows[i],name=csvField(row,"name","product","product_name");if(!name){errors.push("Row "+(i+2)+": product name is required");continue;}
   const price=Number(csvField(row,"selling_price","price")||0),purchase=Number(csvField(row,"purchase_price","cost")||0),stock=Number(csvField(row,"opening_stock","stock","quantity")||0),min=Number(csvField(row,"min_stock","minimum_stock")||0);
   if(!Number.isFinite(price)||price<0||!Number.isFinite(purchase)||purchase<0||!Number.isFinite(stock)||stock<0||!Number.isFinite(min)||min<0){errors.push("Row "+(i+2)+": invalid numeric value");continue;}
   try{if(apiMode){const created=await api.createProduct({name,sku:csvField(row,"sku")||null,barcode:csvField(row,"barcode")||null,selling_price:price,purchase_price:purchase,min_stock:min,tax_rate:Number(csvField(row,"tax_rate","tax")||0),currency_code:settings.currency_code});if(stock>0)await api.adjustStock({product_id:created.id,quantity:stock,reason:"CSV opening stock import"});}else{const id=uid();setData(d=>({...d,products:[...d.products,{id,name,sku:csvField(row,"sku"),barcode:csvField(row,"barcode"),selling_price:price,purchase_price:purchase,stock,min_stock:min,tax_rate:Number(csvField(row,"tax_rate","tax")||0),category:"General"}]}));}count++;}catch(e){errors.push("Row "+(i+2)+": "+e.message);}
  }
  if(apiMode){const r=await api.products();setData(d=>({...d,products:r.items}));}
  return count+" product(s) imported."+(errors.length?" "+errors.slice(0,3).join("; "):"");
 };
 const edit=p=>setForm({name:p.name,sku:p.sku||"",barcode:p.barcode||"",selling_price:p.selling_price??p.price,purchase_price:p.purchase_price||"",stock:p.stock||0,min_stock:p.min_stock||0,tax_rate:p.tax_rate??p.tax??0,category:p.category||"General"});
 return <div className="page"><div className="page-head"><div><p className="eyebrow">CATALOG</p><h2>Products</h2><p>Prices, SKUs, barcodes, tax and stock thresholds.</p></div><input className="searchbox" value={q} onChange={e=>setQ(e.target.value)} placeholder="Search products"/></div>{notice&&<div className="product-toast" role="status">{notice}</div>}<form className="card form-card" onSubmit={save}><div className="section-title"><div><h3>{editing?"Edit product":"Add product"}</h3><small>Keep product data clean because every sale depends on it.</small></div>{editing&&<button type="button" onClick={()=>setEditing(null)}>Cancel</button>}</div><div className="form-grid"><Field label="Product name" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/><Field label="SKU" value={form.sku} onChange={e=>setForm({...form,sku:e.target.value})}/><Field label="Barcode" value={form.barcode} onChange={e=>setForm({...form,barcode:e.target.value})}/><Field label="Selling price" type="number" min="0" value={form.selling_price} onChange={e=>setForm({...form,selling_price:e.target.value})}/><Field label="Purchase price" type="number" min="0" value={form.purchase_price} onChange={e=>setForm({...form,purchase_price:e.target.value})}/><Field label="Opening stock" type="number" value={form.stock} onChange={e=>setForm({...form,stock:e.target.value})}/><Field label="Minimum stock" type="number" min="0" value={form.min_stock} onChange={e=>setForm({...form,min_stock:e.target.value})}/><Field label="Tax %" type="number" min="0" value={form.tax_rate} onChange={e=>setForm({...form,tax_rate:e.target.value})}/></div><button className="primary">{editing?"Update product":"Save product"}</button></form><section className="card"><div className="section-title"><div><h3>{list.length} products</h3><small>Active catalog</small></div><CsvTools rows={list} filename="products.csv" onImport={importProducts}/></div>{list.length?<div className="table-wrap"><table><thead><tr><th>Product</th><th>SKU</th><th>Price</th><th>Stock</th><th>Tax</th><th></th></tr></thead><tbody>{list.map(p=><tr key={p.id}><td><strong>{p.name}</strong><small>{p.category_name||p.category||"General"}</small></td><td>{p.sku||"—"}</td><td>{money(p.selling_price??p.price,settings.currency_code)}</td><td><span className={Number(p.stock)<=Number(p.min_stock)?"warning":""}>{p.stock}</span></td><td>{p.tax_rate??p.tax??0}%</td><td className="actions"><button onClick={()=>{setEditing(p.id);edit(p)}}>Edit</button><button onClick={()=>remove(p.id)}>Archive</button></td></tr>)}</tbody></table></div>:<Empty title="No products" text="Add your first product above."/>}</section></div>
}

function Inventory({data,setData,settings,apiMode}){
 const [selected,setSelected]=useState(data.products[0]?.id||""),[qty,setQty]=useState(""),[reason,setReason]=useState(""),[notice,setNotice]=useState("");
 const importInventory=async rows=>{
  let count=0;const errors=[];
  for(let i=0;i<rows.length;i++){const row=rows[i],identity=csvField(row,"product_id","sku","product","product_name","name");const product=data.products.find(x=>x.id===identity||String(x.sku||"").toLowerCase()===identity.toLowerCase()||x.name.toLowerCase()===identity.toLowerCase());const absoluteStock=csvField(row,"stock","current_stock");const amount=absoluteStock!==""?Number(absoluteStock)-Number(product?.stock||0):Number(csvField(row,"quantity","adjustment","stock_change"));const why=csvField(row,"reason")||"CSV inventory import";
   if(!product||!Number.isFinite(amount)|| (amount===0&&absoluteStock==="")){errors.push("Row "+(i+2)+": provide a valid product/SKU and non-zero quantity");continue;}if(amount===0){count++;continue;}
   try{if(apiMode){await api.adjustStock({product_id:product.id,quantity:amount,reason:why});}else{setData(d=>({...d,products:d.products.map(x=>x.id===product.id?{...x,stock:Number(x.stock||0)+amount}:x),movements:[...d.movements,{id:uid(),product_id:product.id,product_name:product.name,type:"adjustment",quantity:amount,reason:why,created_at:new Date().toISOString()}]}));}count++;}catch(e){errors.push("Row "+(i+2)+": "+e.message);}
  }
  if(apiMode){const r=await api.products();setData(d=>({...d,products:r.items}));}
  return count+" stock adjustment(s) imported."+(errors.length?" "+errors.slice(0,3).join("; "):"");
 };
 const adjust=async e=>{e.preventDefault();if(!selected||!qty||!reason)return setNotice("Select a product, quantity and reason.");try{if(apiMode){const r=await api.adjustStock({product_id:selected,quantity:Number(qty),reason});const ps=await api.products();setData(d=>({...d,products:ps.items,movements:[r.movement,...d.movements]}));}else{const p=data.products.find(x=>x.id===selected);const n=Number(p.stock)+Number(qty);if(n<0)return setNotice("Stock cannot become negative.");setData(d=>({...d,products:d.products.map(x=>x.id===selected?{...x,stock:n}:x),movements:[...d.movements,{id:uid(),product_id:selected,product_name:p.name,type:"adjustment",quantity:Number(qty),reason,created_at:new Date().toISOString()}]}));}setQty("");setReason("");setNotice("Stock adjusted.");}catch(e){setNotice(e.message)}};
 return <div className="page"><div className="page-head"><div><p className="eyebrow">INVENTORY</p><h2>Stock control</h2><p>Every movement should have a quantity, reason, timestamp and user.</p></div></div>{notice&&<div className="alert">{notice}</div>}<div className="stats-grid"><Stat label="Items" value={data.products.length} sub="Active products"/><Stat label="Low stock" value={data.products.filter(x=>Number(x.stock)<=Number(x.min_stock)).length} sub="Needs attention"/><Stat label="Out of stock" value={data.products.filter(x=>Number(x.stock)<=0).length} sub="Immediate action"/><Stat label="Stock units" value={data.products.reduce((s,x)=>s+Number(x.stock||0),0)} sub="Across demo store"/></div><section className="card form-card"><h3>Stock adjustment</h3><div className="form-grid three"><Field label="Product"><select value={selected} onChange={e=>setSelected(e.target.value)}>{data.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Quantity (+ / −)" type="number" value={qty} onChange={e=>setQty(e.target.value)} placeholder="10 or -2"/><Field label="Reason" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Opening correction, damage…"/></div><button className="primary" onClick={adjust}>Apply adjustment</button></section><section className="card"><div className="section-title"><div><h3>Current stock</h3><small>Store-level balances. Import CSV columns: product_id or SKU or product name, quantity, reason.</small></div><CsvTools rows={data.products.map(p=>({product_id:p.id,name:p.name,sku:p.sku||"",stock:p.stock,min_stock:p.min_stock||0}))} filename="inventory.csv" onImport={importInventory}/></div><div className="table-wrap"><table><thead><tr><th>Product</th><th>Stock</th><th>Minimum</th><th>Status</th></tr></thead><tbody>{data.products.map(p=><tr key={p.id}><td>{p.name}</td><td><strong>{p.stock}</strong></td><td>{p.min_stock}</td><td>{Number(p.stock)<=0?<span className="danger">Out of stock</span>:Number(p.stock)<=Number(p.min_stock)?<span className="warning">Low stock</span>:<span className="success">Healthy</span>}</td></tr>)}</tbody></table></div></section></div>
}

function ledgerMoney(value,currency){
 return value===undefined||value===null||value===""?"—":(currency||"INR")+" "+String(value);
}
function ledgerDate(value){
 if(!value)return "—";
 const raw=String(value);
 const date=new Date(/^\d{4}-\d{2}-\d{2}$/.test(raw)?raw+"T00:00:00":raw);
 return Number.isNaN(date.getTime())?raw:date.toLocaleDateString();
}
function ledgerTypeLabel(value){
 return ({
  opening_balance:"Opening balance",
  invoice:"Invoice",
  payment:"Payment",
  sales_return:"Sales return/refund",
  refund:"Refund",
  purchase:"Purchase",
  supplier_payment:"Supplier payment"
 })[value]||String(value||"Transaction").replaceAll("_"," ");
}
function LedgerDetailsModal({kind,person,ledger,loading,error,apiMode,onClose,onRetry,settings}){
 const isCustomer=kind==="Customers";
 const balance=ledger&&(isCustomer?ledger.outstanding_balance:ledger.payable_balance);
 const balanceLabel=isCustomer?"Current outstanding":"Current payable";
 const transactions=ledger?.transactions||[];
 const zero=value=>/^-?0+(?:\.0+)?$/.test(String(value??"0"));
 return <Modal title={kind.slice(0,-1)+" ledger · "+person.name} onClose={onClose} className="ledger-modal">
  {!apiMode?<div className="alert">A live API connection is required to view ledger balances. Demo mode does not generate financial transactions or balances.</div>
   :loading?<div className="ledger-loading" role="status"><div className="spinner"/><span>Loading ledger…</span></div>
   :error?<><div className="alert error" role="alert">{error}</div><button className="secondary" onClick={onRetry}>Retry</button></>
   :!ledger?<Empty title="Ledger unavailable" text="The ledger response was empty. Try again."/ >
   :<>
    <div className="ledger-summary">
     <div><small>Opening balance</small><strong>{ledgerMoney(ledger.opening_balance,settings.currency_code)}</strong></div>
     <div><small>{balanceLabel}</small><strong>{ledgerMoney(balance,settings.currency_code)}</strong></div>
    </div>
    {transactions.length?<div className="table-wrap ledger-table-wrap"><table className="ledger-table"><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Debit</th><th>Credit</th><th>Running balance</th></tr></thead><tbody>
     {transactions.map((entry,index)=><tr key={entry.transaction_id||index}>
      <td>{ledgerDate(entry.transaction_date)}</td>
      <td>{ledgerTypeLabel(entry.transaction_type)}</td>
      <td>{entry.reference_number||entry.reference||"—"}{entry.method&&<small>{entry.method}</small>}</td>
      <td className="ledger-amount">{zero(entry.debit)?"—":ledgerMoney(entry.debit,settings.currency_code)}</td>
      <td className="ledger-amount">{zero(entry.credit)?"—":ledgerMoney(entry.credit,settings.currency_code)}</td>
      <td className="ledger-amount"><strong>{ledgerMoney(entry.running_balance,settings.currency_code)}</strong></td>
     </tr>)}
    </tbody></table></div>:<Empty title="No ledger transactions" text="No opening balance or transactions were returned for this account."/>}
   </>}
 </Modal>;
}

function SupplierPaymentModal({supplier,purchases,currency,apiMode,onClose,onSubmit}){
 const [form,setForm]=useState({purchase_id:"",amount:"",payment_date:today(),method:"cash",reference:""});
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [locked,setLocked]=useState(false);
 const [idempotencyKey]=useState(()=>uid());
 const submitLock=useRef(false);
 const supplierPurchases=purchases.filter(p=>p.supplier_id===supplier.id);
 const update=(key,value)=>setForm(current=>({...current,[key]:value}));
 const close=()=>{if(!busy)onClose();};
 const submit=async event=>{
  event.preventDefault();
  if(submitLock.current)return;
  if(!apiMode){setError("A live API connection is required to record supplier payments.");return;}
  const amount=form.amount.trim();
  if(!/^\d{1,15}(?:\.\d{1,4})?$/.test(amount)||!/[1-9]/.test(amount)){
   setError("Enter a positive amount with no more than 4 decimal places.");
   return;
  }
  if(!form.payment_date){setError("Payment date is required.");return;}
  submitLock.current=true;
  setBusy(true);
  setLocked(true);
  setError("");
  try{
   await onSubmit({
    purchase_id:form.purchase_id||null,
    amount:amount,
    payment_date:form.payment_date,
    method:form.method,
    reference:form.reference.trim()||null,
    idempotency_key:idempotencyKey
   });
  }catch(e){setError(e.message||"Unable to record supplier payment.");}
  finally{submitLock.current=false;setBusy(false);}
 };
 return <Modal title={"Record payment · "+supplier.name} onClose={close} className="supplier-payment-modal">
  {!apiMode&&<div className="alert">A live API connection is required to record a supplier payment. No demo transaction will be created.</div>}
  {error&&<div className="alert error" role="alert">{error}</div>}
  <form className="form-card" onSubmit={submit}>
   <div className="form-grid two">
    <Field label="Purchase (optional)">
     <select value={form.purchase_id} onChange={e=>update("purchase_id",e.target.value)} disabled={!apiMode||busy||locked}>
      <option value="">Unallocated / supplier advance</option>
      {supplierPurchases.map(p=><option key={p.id} value={p.id}>{p.purchase_number||p.id} · Total {ledgerMoney(p.total,currency)} · Paid {ledgerMoney(p.paid_total,currency)}</option>)}
     </select>
    </Field>
    <Field label="Amount">
     <input type="text" inputMode="decimal" autoComplete="off" placeholder="0.0000" value={form.amount} onChange={e=>update("amount",e.target.value)} disabled={!apiMode||busy||locked} required/>
    </Field>
    <Field label="Payment date">
     <input type="date" value={form.payment_date} onChange={e=>update("payment_date",e.target.value)} disabled={!apiMode||busy||locked} required/>
    </Field>
    <Field label="Method">
     <select value={form.method} onChange={e=>update("method",e.target.value)} disabled={!apiMode||busy||locked}>
      <option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank</option><option value="other">Other</option>
     </select>
    </Field>
    <Field label="Reference (optional)">
     <input type="text" maxLength="200" value={form.reference} onChange={e=>update("reference",e.target.value)} disabled={!apiMode||busy||locked}/>
    </Field>
   </div>
   {locked&&error&&<p className="muted-copy">Retry uses the same idempotency key and payment details. Close this dialog to start a new payment.</p>}
   <div className="modal-form-actions">
    <button type="button" className="secondary" onClick={close} disabled={busy}>Cancel</button>
    <button className="primary" disabled={!apiMode||busy}>{busy?"Recording…":locked?"Retry payment":"Record payment"}</button>
   </div>
  </form>
 </Modal>;
}


function CustomerPaymentModal({customer,invoices,currency,apiMode,onClose,onSubmit}){
 const [form,setForm]=useState({invoice_id:"",amount:"",payment_date:today(),method:"cash",reference:""});
 const [error,setError]=useState(""),[busy,setBusy]=useState(false),[locked,setLocked]=useState(false);
 const [idempotencyKey]=useState(()=>uid());const submitLock=useRef(false);
 const customerInvoices=invoices.filter(x=>x.customer_id===customer.id&&["issued","partially_paid"].includes(x.status)&&Number(x.grand_total??x.total??0)>Number(x.paid_total??x.paid??0));
 const update=(key,value)=>setForm(current=>({...current,[key]:value}));
 const submit=async event=>{
  event.preventDefault();if(submitLock.current)return;
  if(!apiMode){setError("A live API connection is required to record customer payments.");return;}
  const amount=form.amount.trim();
  if(!/^[0-9]{1,15}(?:\.[0-9]{1,4})?$/.test(amount)||!/[1-9]/.test(amount)){setError("Enter a positive amount with no more than 4 decimal places.");return;}
  if(!form.payment_date){setError("Payment date is required.");return;}
  submitLock.current=true;setBusy(true);setLocked(true);setError("");
  try{await onSubmit({invoice_id:form.invoice_id||null,amount,payment_date:form.payment_date,method:form.method,reference:form.reference.trim()||null,idempotency_key:idempotencyKey});}
  catch(e){setError(e.message||"Unable to record customer payment.");}
  finally{submitLock.current=false;setBusy(false);}
 };
 return <Modal title={"Record payment · "+customer.name} onClose={()=>{if(!busy)onClose();}} className="customer-payment-modal">
  {!apiMode&&<div className="alert">A live API connection is required to record a customer payment. No demo transaction will be created.</div>}
  {error&&<div className="alert error" role="alert">{error}</div>}
  <form className="form-card" onSubmit={submit}>
   <div className="form-grid two">
    <Field label="Invoice (optional)"><select value={form.invoice_id} onChange={e=>update("invoice_id",e.target.value)} disabled={!apiMode||busy||locked}><option value="">Unallocated / customer advance</option>{customerInvoices.map(i=><option key={i.id} value={i.id}>{i.invoice_number||i.id} · Total {ledgerMoney(i.grand_total??i.total,currency)} · Due {ledgerMoney(Math.max(0,Number(i.grand_total??i.total??0)-Number(i.paid_total??i.paid??0)),currency)}</option>)}</select></Field>
    <Field label="Amount"><input type="text" inputMode="decimal" placeholder="0.0000" value={form.amount} onChange={e=>update("amount",e.target.value)} disabled={!apiMode||busy||locked} required/></Field>
    <Field label="Payment date"><input type="date" value={form.payment_date} onChange={e=>update("payment_date",e.target.value)} disabled={!apiMode||busy||locked} required/></Field>
    <Field label="Method"><select value={form.method} onChange={e=>update("method",e.target.value)} disabled={!apiMode||busy||locked}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank</option><option value="other">Other</option></select></Field>
    <Field label="Reference (optional)"><input type="text" maxLength="200" value={form.reference} onChange={e=>update("reference",e.target.value)} disabled={!apiMode||busy||locked}/></Field>
   </div>
   {locked&&error&&<p className="muted-copy">Retry uses the same idempotency key and payment details. Close this dialog to start a new payment.</p>}
   <div className="modal-form-actions"><button type="button" className="secondary" onClick={()=>{if(!busy)onClose();}} disabled={busy}>Cancel</button><button className="primary" disabled={!apiMode||busy}>{busy?"Recording…":locked?"Retry payment":"Record payment"}</button></div>
  </form>
 </Modal>;
}

function People({kind,data,setData,apiMode}){
 const isCustomer=kind==="Customers",items=isCustomer?data.customers:data.suppliers,setItems=isCustomer?"customers":"suppliers";
 const [form,setForm]=useState({name:"",phone:"",email:"",tax_id:""}),[q,setQ]=useState(""),[notice,setNotice]=useState(""),[showForm,setShowForm]=useState(false),[saving,setSaving]=useState(false);
 const [ledgerTarget,setLedgerTarget]=useState(null),[ledger,setLedger]=useState(null),[ledgerLoading,setLedgerLoading]=useState(false),[ledgerError,setLedgerError]=useState("");
 const [paymentTarget,setPaymentTarget]=useState(null);
 const ledgerRequest=useRef(0);
 const list=items.filter(x=>(x.name+" "+(x.phone||"")+" "+(x.email||"")).toLowerCase().includes(q.toLowerCase()));
 const importPeople=async rows=>{
  let count=0;const errors=[];
  for(let i=0;i<rows.length;i++){
   const row=rows[i],name=csvField(row,"name","customer_name","supplier_name");
   if(!name){errors.push("Row "+(i+2)+": name is required");continue;}
   const payload={name,phone:csvField(row,"phone","mobile"),email:csvField(row,"email"),tax_id:csvField(row,"tax_id","gstin","taxid")||null};
   try{
    if(apiMode){if(isCustomer)await api.createCustomer(payload);else await api.createSupplier(payload);}
    else setData(d=>({...d,[setItems]:[...d[setItems],{...payload,id:uid(),created_at:new Date().toISOString()}]}));
    count++;
   }catch(e){errors.push("Row "+(i+2)+": "+e.message);}
  }
  if(apiMode){const r=isCustomer?await api.customers():await api.suppliers();setData(d=>({...d,[setItems]:r.items}));}
  return count+" "+kind.toLowerCase()+" record(s) imported."+(errors.length?" "+errors.slice(0,3).join("; "):"");
 };
 const save=async e=>{
  e.preventDefault();if(saving)return;
  if(!form.name.trim())return setNotice("Name is required.");
  const normalizedEmail=form.email.trim().toLowerCase();
  if(isCustomer&&normalizedEmail&&items.some(x=>(x.email||"").trim().toLowerCase()===normalizedEmail))return setNotice("A customer with this email already exists.");
  setSaving(true);setNotice("");
  try{
   const payload={...form,email:normalizedEmail||null};
   if(apiMode){
    if(isCustomer)await api.createCustomer(payload);else await api.createSupplier(payload);
    const r=isCustomer?await api.customers():await api.suppliers();
    setData(d=>({...d,[setItems]:r.items}));
   }else setData(d=>({...d,[setItems]:[...d[setItems],{...payload,id:uid(),created_at:new Date().toISOString()}]}));
   setForm({name:"",phone:"",email:"",tax_id:""});setShowForm(false);
   setNotice((isCustomer?"Customer":"Supplier")+" saved successfully.");
  }catch(e){setNotice(e.message||"Unable to save record.");}
  finally{setSaving(false);}
 };
 const viewLedger=async person=>{
  const requestId=++ledgerRequest.current;
  setLedgerTarget(person);setLedger(null);setLedgerError("");setLedgerLoading(apiMode);
  if(!apiMode)return;
  try{
   const result=isCustomer?await api.customerLedger(person.id):await api.supplierLedger(person.id);
   if(requestId===ledgerRequest.current)setLedger(result);
  }catch(e){if(requestId===ledgerRequest.current)setLedgerError(e.message||"Unable to load ledger.");}
  finally{if(requestId===ledgerRequest.current)setLedgerLoading(false);}
 };
 const closeLedger=()=>{ledgerRequest.current++;setLedgerTarget(null);setLedger(null);setLedgerError("");setLedgerLoading(false);};
 const submitSupplierPayment=async payload=>{
  const supplier=paymentTarget;
  if(!supplier)throw new Error("Select a supplier before recording payment.");
  const result=await api.supplierPayment(supplier.id,payload);
  setPaymentTarget(null);
  setNotice(result.idempotent?"Payment was already recorded. Refreshing supplier ledger.":"Payment recorded. Refreshing supplier ledger.");
  const requestId=++ledgerRequest.current;
  setLedgerTarget(supplier);setLedger(null);setLedgerError("");setLedgerLoading(true);
  try{
   const [ledgerResult,suppliersResult,purchasesResult]=await Promise.all([
    api.supplierLedger(supplier.id),api.suppliers(),api.purchaseList()
   ]);
   if(requestId!==ledgerRequest.current)return;
   const refreshedSupplier=suppliersResult.items.find(item=>item.id===supplier.id)||supplier;
   setData(d=>({...d,suppliers:suppliersResult.items,purchases:purchasesResult.items}));
   setLedgerTarget(refreshedSupplier);setLedger(ledgerResult);
   setNotice("Supplier payment recorded and ledger data refreshed.");
  }catch(e){
   if(requestId===ledgerRequest.current){
    setLedgerError(e.message||"Unable to refresh ledger data.");
    setNotice("Payment was recorded, but refreshed ledger data could not be loaded: "+(e.message||"request failed"));
   }
  }finally{if(requestId===ledgerRequest.current)setLedgerLoading(false);}
 };
 const submitCustomerPayment=async payload=>{
  const customer=paymentTarget;if(!customer)throw new Error("Select a customer before recording payment.");
  const result=await api.customerPayment(customer.id,payload);setPaymentTarget(null);
  setNotice(result.idempotent?"Payment was already recorded. Refreshing customer ledger.":"Payment recorded. Refreshing customer ledger.");
  const requestId=++ledgerRequest.current;setLedgerTarget(customer);setLedger(null);setLedgerError("");setLedgerLoading(true);
  try{
   const [ledgerResult,customersResult,invoicesResult]=await Promise.all([api.customerLedger(customer.id),api.customers(),api.invoices()]);
   if(requestId!==ledgerRequest.current)return;
   const refreshed=customersResult.items.find(item=>item.id===customer.id)||customer;
   setData(d=>({...d,customers:customersResult.items,sales:invoicesResult.items}));
   setLedgerTarget(refreshed);setLedger(ledgerResult);setNotice("Customer payment recorded and ledger data refreshed.");
  }catch(e){if(requestId===ledgerRequest.current){setLedgerError(e.message||"Unable to refresh ledger data.");setNotice("Payment was recorded, but refreshed ledger data could not be loaded: "+(e.message||"request failed"));}}
  finally{if(requestId===ledgerRequest.current)setLedgerLoading(false);}
 };

 return <div className="page">
  <div className="page-head"><div><p className="eyebrow">RELATIONSHIPS</p><h2>{kind}</h2><p>{isCustomer?"Customer profiles and transaction history.":"Supplier contacts and purchase history."}</p></div>
   <div className="head-actions"><input className="searchbox" value={q} onChange={e=>setQ(e.target.value)} placeholder={"Search "+kind.toLowerCase()}/><button className="primary" onClick={()=>{setNotice("");setShowForm(true);}}>+ Add {isCustomer?"Customer":"Supplier"}</button></div>
  </div>
  {notice&&<div className="alert" role="status">{notice}</div>}
  {!apiMode&&<div className="alert">Ledger balances and supplier payments require a live API connection. Demo mode does not generate financial history.</div>}
  <section className="card">
   <div className="section-title"><div><h3>{list.length} {kind.toLowerCase()}</h3><small>Contact records for your business</small></div><CsvTools rows={list} filename={kind.toLowerCase()+".csv"} onImport={importPeople}/></div>
   {list.length?<div className="table-wrap"><table><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>{isCustomer?"GSTIN":"GSTIN / Tax ID"}</th><th>Opening balance</th><th className="actions">Actions</th></tr></thead><tbody>
    {list.map(person=><tr key={person.id}>
     <td><strong>{person.name}</strong></td><td>{person.phone||"—"}</td><td>{person.email||"—"}</td><td>{person.tax_id||"—"}</td>
     <td>{apiMode?ledgerMoney(person.opening_balance,data.settings.currency_code):"Live API required"}</td>
     <td><div className="people-actions">
      <button type="button" className="secondary" onClick={()=>viewLedger(person)}>View Ledger</button>
      <button type="button" className="primary" onClick={()=>setPaymentTarget(person)}>Record Payment</button>
     </div></td>
    </tr>)}
   </tbody></table></div>:<Empty title={"No "+kind.toLowerCase()+" yet"} text={"Use Add "+(isCustomer?"Customer":"Supplier")+" to create the first record."}/>}
  </section>
  {showForm&&<Modal title={"Add "+(isCustomer?"customer":"supplier")} onClose={()=>setShowForm(false)}>
   <form className="form-card" onSubmit={save}><p className="muted-copy">{isCustomer?"Save customer contact details for faster billing and transaction history.":"Save supplier details for purchase records and follow-up."}</p>
    <div className="form-grid"><Field label="Name" value={form.name} required onChange={e=>setForm({...form,name:e.target.value})}/><Field label="Phone" type="tel" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/><Field label="Email" type="email" value={form.email} required={isCustomer} onChange={e=>setForm({...form,email:e.target.value})}/><Field label={isCustomer?"GSTIN (optional)":"GSTIN / Tax ID (optional)"} value={form.tax_id} onChange={e=>setForm({...form,tax_id:e.target.value})}/></div>
    <div className="modal-form-actions"><button type="button" className="secondary" onClick={()=>setShowForm(false)}>Cancel</button><button className="primary" disabled={saving}>{saving?"Saving…":"Save "+(isCustomer?"Customer":"Supplier")}</button></div>
   </form>
  </Modal>}
  {ledgerTarget&&<LedgerDetailsModal kind={kind} person={ledgerTarget} ledger={ledger} loading={ledgerLoading} error={ledgerError} apiMode={apiMode} onClose={closeLedger} onRetry={()=>viewLedger(ledgerTarget)} settings={data.settings}/>}
  {paymentTarget&&(isCustomer
   ?<CustomerPaymentModal customer={paymentTarget} invoices={data.sales} currency={data.settings.currency_code} apiMode={apiMode} onClose={()=>setPaymentTarget(null)} onSubmit={submitCustomerPayment}/>
   :<SupplierPaymentModal supplier={paymentTarget} purchases={data.purchases} currency={data.settings.currency_code} apiMode={apiMode} onClose={()=>setPaymentTarget(null)} onSubmit={submitSupplierPayment}/>
  )}
 </div>;
}

function Purchases({data,setData,settings,apiMode}){
 const [supplier,setSupplier]=useState(""),[product,setProduct]=useState(data.products[0]?.id||""),[qty,setQty]=useState(""),[cost,setCost]=useState(""),[paid,setPaid]=useState(""),[notice,setNotice]=useState("");
 const importPurchases=async rows=>{
  let count=0;const errors=[];
  for(let i=0;i<rows.length;i++){const row=rows[i],identity=csvField(row,"product_id","sku","product","product_name","name");const itemProduct=data.products.find(x=>x.id===identity||String(x.sku||"").toLowerCase()===identity.toLowerCase()||x.name.toLowerCase()===identity.toLowerCase());const quantity=Number(csvField(row,"quantity","qty")),unitCost=Number(csvField(row,"unit_cost","purchase_price","cost")),taxRate=Number(csvField(row,"tax_rate")||0),paymentAmount=Number(csvField(row,"paid","amount_paid")||0),purchaseTotal=quantity*unitCost*(1+taxRate/100);const supplierName=csvField(row,"supplier_id","supplier");const itemSupplier=data.suppliers.find(x=>x.id===supplierName||x.name.toLowerCase()===supplierName.toLowerCase());
   if(!itemProduct||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitCost)||unitCost<0||!Number.isFinite(taxRate)||taxRate<0){errors.push("Row "+(i+2)+": provide a valid product, positive quantity and unit cost");continue;}if(!Number.isFinite(paymentAmount)||paymentAmount<0||paymentAmount>purchaseTotal+0.0000001){errors.push("Row "+(i+2)+": amount paid cannot exceed the purchase total");continue;}
   try{if(apiMode){await api.purchases({supplier_id:itemSupplier?.id||undefined,currency_code:settings.currency_code,payment_method:"cash",payment_amount:paymentAmount,items:[{product_id:itemProduct.id,quantity,unit_cost:unitCost,tax_rate:taxRate}],idempotency_key:uid()});}else{const purchase={id:uid(),number:"PUR-"+String(data.purchases.length+count+1).padStart(6,"0"),supplier_id:itemSupplier?.id||null,total:purchaseTotal,paid:paymentAmount,created_at:new Date().toISOString(),product_name:itemProduct.name,quantity,unit_cost:unitCost};setData(d=>({...d,purchases:[...d.purchases,purchase],products:d.products.map(x=>x.id===itemProduct.id?{...x,stock:Number(x.stock||0)+quantity,purchase_price:unitCost}:x)}));}count++;}catch(e){errors.push("Row "+(i+2)+": "+e.message);}
  }
  if(apiMode){const [products,purchases]=await Promise.all([api.products(),api.purchaseList()]);setData(d=>({...d,products:products.items,purchases:purchases.items}));}
  return count+" purchase row(s) imported."+(errors.length?" "+errors.slice(0,3).join("; "):"");
 };
 const save=async e=>{
  e.preventDefault();if(!product||!qty||!cost)return setNotice("Product, quantity and unit cost are required.");
  const quantity=Number(qty),unitCost=Number(cost),payment=Number(paid||0),total=quantity*unitCost;
  if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitCost)||unitCost<0||!Number.isFinite(payment)||payment<0)return setNotice("Enter valid purchase quantities and amounts.");
  if(payment>total+0.0000001)return setNotice("Amount paid cannot exceed the purchase total.");
  try{
   const item={product_id:product,quantity,unit_cost:unitCost,tax_rate:0};
   if(apiMode){
    await api.purchases({supplier_id:supplier||undefined,currency_code:settings.currency_code,payment_method:"cash",payment_amount:payment,items:[item],idempotency_key:uid()});
    const [products,purchases]=await Promise.all([api.products(),api.purchaseList()]);
    setData(d=>({...d,products:products.items,purchases:purchases.items}));
   }else{
    const p=data.products.find(x=>x.id===product),purchase={id:uid(),number:"PUR-"+String(data.purchases.length+1).padStart(6,"0"),supplier_id:supplier,total,paid:payment,created_at:new Date().toISOString(),product_name:p.name,quantity,unit_cost:unitCost};
    setData(d=>({...d,purchases:[...d.purchases,purchase],products:d.products.map(x=>x.id===product?{...x,stock:Number(x.stock)+quantity,purchase_price:unitCost}:x),movements:[...d.movements,{id:uid(),product_id:product,product_name:p.name,type:"purchase",quantity,reason:purchase.number,created_at:new Date().toISOString()}]}));
   }
   setQty("");setCost("");setPaid("");setNotice("Purchase received and stock updated.");
  }catch(e){setNotice(e.message||"Unable to receive purchase.");}
 };
 return <div className="page"><div className="page-head"><div><p className="eyebrow">PURCHASING</p><h2>Purchases</h2><p>Receive stock, update cost and keep supplier balances traceable.</p></div></div>{notice&&<div className="alert">{notice}</div>}<section className="card form-card"><h3>Receive purchase</h3><div className="form-grid"><Field label="Supplier"><select value={supplier} onChange={e=>setSupplier(e.target.value)}><option value="">Walk-in / none</option>{data.suppliers.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></Field><Field label="Product"><select value={product} onChange={e=>setProduct(e.target.value)}>{data.products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Quantity" type="number" min="0" value={qty} onChange={e=>setQty(e.target.value)}/><Field label="Unit cost" type="number" min="0" value={cost} onChange={e=>setCost(e.target.value)}/><Field label="Amount paid" type="number" min="0" value={paid} onChange={e=>setPaid(e.target.value)}/></div><button className="primary" onClick={save}>Receive purchase</button></section><section className="card"><div className="section-title"><div><h3>Purchase history</h3><small>Import CSV columns: product/SKU, quantity, unit_cost, optional supplier and paid.</small></div><CsvTools rows={data.purchases.flatMap(p=>Array.isArray(p.items)&&p.items.length?p.items.map(i=>({purchase_number:p.purchase_number||p.number||"",supplier:p.supplier_name||p.supplier_id||"",product_id:i.product_id||"",product_name:i.product_name||"",sku:i.sku||"",quantity:i.quantity||"",unit_cost:i.unit_cost||0,paid:p.paid_total??p.paid??0,created_at:p.created_at||""})):[{purchase_number:p.purchase_number||p.number||"",supplier:p.supplier_name||p.supplier_id||"",product_id:p.product_id||"",product_name:p.product_name||"",sku:p.sku||"",quantity:p.quantity||"",unit_cost:p.unit_cost||0,paid:p.paid_total??p.paid??0,created_at:p.created_at||""}])} filename="purchases.csv" onImport={importPurchases}/></div>{data.purchases.length?<div className="table-wrap"><table><thead><tr><th>Number</th><th>Product</th><th>Qty</th><th>Cost</th><th>Total</th><th>Date</th></tr></thead><tbody>{data.purchases.slice().reverse().map(x=><tr key={x.id}><td>{x.number||x.purchase_number}</td><td>{x.product_name||"Multiple items"}</td><td>{x.quantity||"—"}</td><td>{x.unit_cost?money(x.unit_cost,settings.currency_code):"—"}</td><td>{money(x.total,settings.currency_code)}</td><td>{new Date(x.created_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>:<Empty title="No purchases yet" text="Received purchases will appear here."/>}</section></div>
}

function Reports({data,settings,apiMode}){
 const [selectedInvoice,setSelectedInvoice]=useState(null);
 const importBills=async rows=>{
  let count=0;const errors=[];
  for(let i=0;i<rows.length;i++){const row=rows[i],identity=csvField(row,"product_id","sku","product","product_name","item");const product=data.products.find(x=>x.id===identity||String(x.sku||"").toLowerCase()===identity.toLowerCase()||x.name.toLowerCase()===identity.toLowerCase());const quantity=Number(csvField(row,"quantity","qty")||1),unitPrice=Number(csvField(row,"unit_price","selling_price","price"));const methodValue=(csvField(row,"payment_method","method")||"cash").toLowerCase();const paymentMethod=["cash","upi","card","bank","other"].includes(methodValue)?methodValue:"cash";const customerKey=csvField(row,"customer_id","customer_email","customer");const customer=data.customers.find(x=>x.id===customerKey||(x.email||"").toLowerCase()===customerKey.toLowerCase()||(x.name||"").toLowerCase()===customerKey.toLowerCase());
   if(!product||!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(unitPrice)||unitPrice<0){errors.push("Row "+(i+2)+": provide a valid product/SKU, quantity and unit_price");continue;}
   try{if(apiMode){await api.sales({customer_id:customer?.id||undefined,currency_code:settings.currency_code,discount_total:Number(csvField(row,"discount_total","discount")||0),payment_method:paymentMethod,payment_amount:Number(csvField(row,"payment_amount","paid")||quantity*unitPrice),items:[{product_id:product.id,quantity,unit_price:unitPrice,discount_amount:0}],idempotency_key:uid()});}else{const tax=quantity*unitPrice*Number(product.tax_rate??product.tax??0)/100,total=quantity*unitPrice+tax;const sale={id:uid(),invoice:"INV-IMPORT-"+String(data.sales.length+count+1).padStart(5,"0"),createdAt:new Date().toISOString(),customer:customer?.name||"",customer_id:customer?.id||"",method:paymentMethod,paid:Number(csvField(row,"payment_amount","paid")||total),total,cart:[{...product,price:unitPrice,qty:quantity}]};setData(d=>({...d,sales:[...d.sales,sale],products:d.products.map(x=>x.id===product.id?{...x,stock:Number(x.stock||0)-quantity}:x)}));}count++;}catch(e){errors.push("Row "+(i+2)+": "+e.message);}
  }
  if(apiMode){const [invoices,products]=await Promise.all([api.invoices(),api.products()]);setData(d=>({...d,sales:invoices.items,products:products.items}));}
  return count+" bill(s) imported. Each CSV row creates a separate bill."+(errors.length?" "+errors.slice(0,3).join("; "):"");
 };

 const [range,setRange]=useState("today"),sales=data.sales.filter(x=>range==="today"?String(x.createdAt||x.created_at).slice(0,10)===today():true),total=sales.reduce((s,x)=>s+Number(x.total||x.grand_total||0),0);
 const methods={};sales.forEach(x=>{const m=x.method||x.payment_method||"cash";methods[m]=(methods[m]||0)+Number(x.paid||x.payment_amount||x.grand_total||0)});
 const top={};sales.forEach(x=>(x.cart||[]).forEach(i=>{top[i.name]=(top[i.name]||0)+i.qty}));
 return <div className="page"><div className="page-head"><div><p className="eyebrow">ANALYTICS</p><h2>Reports</h2><p>Sales, payment mix and product performance from the same transaction data.</p></div><select className="searchbox small-select" value={range} onChange={e=>setRange(e.target.value)}><option value="today">Today</option><option value="all">All time</option></select></div><div className="stats-grid"><Stat label="Sales" value={money(total,settings.currency_code)} sub={sales.length+" bills"}/><Stat label="Average bill" value={money(sales.length?total/sales.length:0,settings.currency_code)} sub="Per transaction"/><Stat label="Cash" value={money(methods.cash||0,settings.currency_code)} sub="Collected"/><Stat label="UPI" value={money(methods.upi||0,settings.currency_code)} sub="Collected"/></div><div className="dashboard-grid"><section className="card"><h3>Payment mix</h3>{Object.entries(methods).map(([m,v])=><div className="metric-row" key={m}><span>{m.toUpperCase()}</span><strong>{money(v,settings.currency_code)}</strong></div>)}{!Object.keys(methods).length&&<Empty title="No payment data" text="Complete a sale to see the breakdown."/>}</section><section className="card"><h3>Top products</h3>{Object.entries(top).sort((a,b)=>b[1]-a[1]).slice(0,10).map(([n,v])=><div className="metric-row" key={n}><span>{n}</span><strong>{v} units</strong></div>)}{!Object.keys(top).length&&<Empty title="No product data" text="Sales will populate this report."/>}</section></div><section className="card"><div className="section-title"><div><h3>Sales ledger</h3><small>Import CSV columns: product/SKU, quantity, unit_price, optional customer and payment_method. Each row creates one bill.</small></div><CsvTools rows={sales.map(x=>({invoice:x.invoice||x.invoice_number||"",date:x.createdAt||x.created_at||"",customer:x.customer_name||x.customer||"",payment_method:x.method||x.payment_method||"cash",subtotal:x.subtotal||"",tax:x.tax_total||"",total:x.total||x.grand_total||0,paid:x.paid||x.paid_total||x.payment_amount||0,status:x.status||""}))} filename="sales.csv" onImport={importBills}/></div>{sales.length?<div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Date</th><th>Payment</th><th>Total</th><th></th></tr></thead><tbody>{sales.slice().reverse().map(x=><tr key={x.id}><td><button className="invoice-link" onClick={()=>setSelectedInvoice(x)}>{x.invoice||x.invoice_number}</button></td><td>{new Date(x.createdAt||x.created_at).toLocaleString()}</td><td>{(x.method||x.payment_method||"cash").toUpperCase()}</td><td><strong>{money(x.total||x.grand_total,settings.currency_code)}</strong></td><td><button className="secondary" onClick={()=>setSelectedInvoice(x)}>View / Print</button></td></tr>)}</tbody></table></div>:<Empty title="No sales yet" text="Your sales ledger will appear here."/>}</section>{selectedInvoice&&<InvoiceRecordViewer record={selectedInvoice} settings={settings} apiMode={apiMode} onClose={()=>setSelectedInvoice(null)}/>}</div>
}

function RestaurantReports({settings,apiMode}){
 const todayDate=new Date().toISOString().slice(0,10);
 const monthStart=todayDate.slice(0,8)+"01";
 const [filters,setFilters]=useState({from_date:monthStart,to_date:todayDate,order_type:""});
 const [report,setReport]=useState(null),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const load=async()=>{
  if(filters.from_date>filters.to_date){setNotice("From date must be on or before To date.");return;}
  setBusy(true);setNotice("");
  try{const result=await api.restaurantReports(filters);setReport(result);}
  catch(e){setNotice(e.message||"Unable to load restaurant reports.");}
  finally{setBusy(false);}
 };
 useEffect(()=>{if(apiMode)load();},[apiMode,filters.from_date,filters.to_date,filters.order_type]);
 if(!apiMode)return <div className="page"><h2>Restaurant reports</h2><div className="alert">Connect the restaurant API to view reports.</div></div>;
 const summary=report?.summary||{};
 return <div className="page">
  <div className="page-head"><div><p className="eyebrow">RESTAURANT ANALYTICS</p><h2>Restaurant reports</h2><p>Completed restaurant bills, payment collection and item performance.</p></div><button className="secondary" type="button" onClick={load} disabled={busy}>{busy?"Loading…":"Refresh"}</button></div>
  <section className="card form-card"><div className="form-grid">
   <Field label="From date"><input type="date" value={filters.from_date} max={todayDate} onChange={e=>setFilters(v=>({...v,from_date:e.target.value}))}/></Field>
   <Field label="To date"><input type="date" value={filters.to_date} max={todayDate} onChange={e=>setFilters(v=>({...v,to_date:e.target.value}))}/></Field>
   <Field label="Order type"><select value={filters.order_type} onChange={e=>setFilters(v=>({...v,order_type:e.target.value}))}><option value="">All order types</option><option value="dine_in">Dine-in</option><option value="takeaway">Takeaway</option><option value="delivery">Delivery</option></select></Field>
  </div></section>
  {notice&&<div className="alert" role="status">{notice}</div>}
  <div className="stats-grid">
   <Stat label="Completed bills" value={summary.order_count??"—"} sub="Billed / closed orders"/>
   <Stat label="Sales total" value={money(summary.sales_total,settings.currency_code)} sub="Invoice grand totals"/>
   <Stat label="Paid total" value={money(summary.paid_total,settings.currency_code)} sub="Invoice paid totals"/>
   <Stat label="Average bill" value={money(summary.average_bill,settings.currency_code)} sub="Per completed bill"/>
  </div>
  <div className="dashboard-grid">
   <section className="card"><h3>Order type breakdown</h3>{report?.channels?.length?<div className="table-wrap"><table><thead><tr><th>Type</th><th>Orders</th><th>Sales</th></tr></thead><tbody>{report.channels.map(row=><tr key={row.order_type}><td>{row.order_type==="dine_in"?"Dine-in":row.order_type==="takeaway"?"Takeaway":"Delivery"}</td><td>{row.order_count}</td><td><strong>{money(row.sales_total,settings.currency_code)}</strong></td></tr>)}</tbody></table></div>:<Empty title="No completed orders" text="Completed bills in this date range will appear here."/>}</section>
   <section className="card"><h3>Payment methods</h3>{report?.payments?.length?<div className="table-wrap"><table><thead><tr><th>Method</th><th>Payments</th><th>Collected</th></tr></thead><tbody>{report.payments.map(row=><tr key={row.method}><td>{String(row.method||"other").toUpperCase()}</td><td>{row.payment_count}</td><td><strong>{money(row.amount,settings.currency_code)}</strong></td></tr>)}</tbody></table></div>:<Empty title="No payment data" text="Paid restaurant transactions will appear here."/>}</section>
  </div>
  <section className="card"><h3>Top selling items</h3>{report?.items?.length?<div className="table-wrap"><table><thead><tr><th>Item</th><th>Quantity</th><th>Sales</th></tr></thead><tbody>{report.items.map((row,index)=><tr key={(row.product_id||"custom")+"-"+row.product_name+"-"+index}><td>{row.product_name||"Item"}</td><td>{Number(row.quantity||0).toLocaleString()}</td><td><strong>{money(row.sales_total,settings.currency_code)}</strong></td></tr>)}</tbody></table></div>:<Empty title="No item sales" text="Invoice items from completed restaurant bills will appear here."/>}</section>
  <small className="muted">Reports include billed and closed restaurant orders only. Open orders are excluded. Amounts are based on saved invoices and payments.</small>
 </div>;
}

function Returns({data,setData,settings,apiMode}){
 const [invoice,setInvoice]=useState(""),[loadedInvoice,setLoadedInvoice]=useState(null),[product,setProduct]=useState(""),[qty,setQty]=useState("1"),[reason,setReason]=useState(""),[method,setMethod]=useState("cash"),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const loadInvoice=async()=>{
  setNotice("");setLoadedInvoice(null);setProduct("");
  if(!invoice.trim())return setNotice("Enter an invoice number first.");
  try{
   if(apiMode){const r=await api.invoice(invoice.trim());setLoadedInvoice({invoice:r.invoice,items:r.items});if(!r.items?.length)setNotice("No items were found on this invoice.");}
   else{const found=data.sales.find(x=>(x.invoice||x.invoice_number)===invoice.trim());if(!found)return setNotice("Invoice not found.");setLoadedInvoice({invoice:found,items:(found.cart||[]).map(x=>({...x,id:x.id,product_name:x.name,quantity:x.qty,unit_price:x.price,returned_quantity:0}))});}
  }catch(e){setNotice(e.message||"Unable to load invoice.");}
 };
 const availableItems=(loadedInvoice?.items||[]).filter(x=>Number(x.quantity??x.qty)-Number(x.returned_quantity||0)>0);
 const selectedItem=availableItems.find(x=>x.id===product);
 const save=async e=>{
  e.preventDefault();if(!loadedInvoice)return setNotice("Load a valid invoice before processing the return.");if(!selectedItem)return setNotice("Select an item from the invoice.");if(!qty||Number(qty)<=0)return setNotice("Enter a valid return quantity.");
  const remaining=Number(selectedItem.quantity??selectedItem.qty)-Number(selectedItem.returned_quantity||0);if(Number(qty)>remaining)return setNotice("Return quantity exceeds the remaining sold quantity.");
  setBusy(true);setNotice("");
  try{
   if(apiMode){
    await api.returns({invoice_id:loadedInvoice.invoice.id,reason:reason||"Customer return",payment_method:method,items:[{invoice_item_id:selectedItem.id,quantity:Number(qty)}],idempotency_key:uid()});
    setNotice("Return completed. Inventory and refund records have been updated.");notifyUser("Return processed successfully.");
   }else{
    const price=Number(selectedItem.unit_price??selectedItem.price??0),amount=price*Number(qty);
    const r={id:uid(),number:"RET-"+String(data.returns.length+1).padStart(6,"0"),invoice:invoice.trim(),product_name:selectedItem.product_name||selectedItem.name,quantity:Number(qty),amount,reason,created_at:new Date().toISOString()};
    setData(d=>({...d,returns:[...d.returns,r],products:d.products.map(p=>p.id===(selectedItem.product_id||selectedItem.id)?{...p,stock:Number(p.stock)+Number(qty)}:p)}));
    setNotice("Return completed and stock restored.");notifyUser("Return processed successfully · stock restored.");
   }
   setQty("1");setReason("");await loadInvoice();setNotice(apiMode?"Return completed. Inventory and refund records have been updated.":"Return completed and stock restored.");
  }catch(e){setNotice(e.message||"Unable to complete return.");}finally{setBusy(false);}
 };
 return <div className="page"><div className="page-head"><div><p className="eyebrow">RETURNS & REFUNDS</p><h2>Returns</h2><p>Choose a sold item from the invoice to return it and restore inventory.</p></div></div>{notice&&<div className="alert">{notice}</div>}<form className="card form-card" onSubmit={save}><h3>Process return</h3><div className="return-load-row"><Field label="Invoice number" value={invoice} onChange={e=>{setInvoice(e.target.value);setLoadedInvoice(null);setProduct("");}} placeholder="INV-000001"/><button type="button" className="secondary" onClick={loadInvoice} disabled={busy}>Load invoice</button></div>{loadedInvoice&&<div className="return-invoice-summary"><strong>{loadedInvoice.invoice.invoice_number||loadedInvoice.invoice.invoice||invoice}</strong><span>{loadedInvoice.items.length} invoice item(s)</span><span>{loadedInvoice.invoice.customer_name||"Walk-in customer"}</span></div>}<div className="form-grid"><Field label="Item"><select value={product} onChange={e=>setProduct(e.target.value)} disabled={!loadedInvoice||!availableItems.length}><option value="">{loadedInvoice?(availableItems.length?"Select item":"No returnable items"):"Load invoice first"}</option>{availableItems.map(x=><option key={x.id} value={x.id}>{x.product_name||x.description||x.name} · {Number(x.quantity??x.qty)-Number(x.returned_quantity||0)} available</option>)}</select></Field><Field label="Quantity" type="number" min="1" max={selectedItem?Number(selectedItem.quantity??selectedItem.qty)-Number(selectedItem.returned_quantity||0):undefined} value={qty} onChange={e=>setQty(e.target.value)}/><Field label="Refund method"><select value={method} onChange={e=>setMethod(e.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="other">Other</option></select></Field><Field label="Reason" value={reason} onChange={e=>setReason(e.target.value)} placeholder="Customer return"/></div><button className="primary" disabled={busy||!loadedInvoice}>{busy?"Processing…":"Complete return"}</button></form><section className="card"><div className="section-title"><h3>Return history</h3><button className="secondary" onClick={()=>downloadCSV(data.returns,"returns.csv")}>Export CSV</button></div>{data.returns.length?<div className="table-wrap"><table><thead><tr><th>Return</th><th>Invoice</th><th>Item</th><th>Qty</th><th>Refund</th><th>Date</th></tr></thead><tbody>{data.returns.slice().reverse().map(r=><tr key={r.id}><td>{r.number||r.return_number}</td><td>{r.invoice||r.invoice_number}</td><td>{r.product_name||r.item_name}</td><td>{r.quantity}</td><td>{money(r.amount||r.total,settings.currency_code)}</td><td>{new Date(r.created_at).toLocaleDateString()}</td></tr>)}</tbody></table></div>:<Empty title="No returns" text="Completed returns will appear here."/>}</section></div>
}

function TokenDisplay({apiMode}) {
 const [tokens,setTokens]=useState([]);
 const [loading,setLoading]=useState(true);
 const [notice,setNotice]=useState("");
 const [refreshing,setRefreshing]=useState(false);
 const [tokenDate,setTokenDate]=useState("");
 useEffect(()=>{
  if(!apiMode){setLoading(false);setNotice("Connect the business API to show live tokens.");return;}
  let cancelled=false,timer=null,inFlight=false;
  const poll=async()=>{
   if(cancelled||document.visibilityState==="hidden"||inFlight)return;
   inFlight=true;setRefreshing(true);
   try{
    const result=await api.restaurantTokenDisplay();
    if(!cancelled){setTokens(result.items||[]);setTokenDate(result.token_date||"");setNotice("");}
   }catch(error){if(!cancelled)setNotice(error.message||"Unable to load tokens.");}
   finally{inFlight=false;if(!cancelled){setLoading(false);setRefreshing(false);}}
  };
  const start=()=>{if(document.visibilityState!=="visible"||timer!==null)return;poll();timer=window.setInterval(poll,5000);};
  const onVisibility=()=>{if(document.visibilityState==="hidden"){if(timer!==null)window.clearInterval(timer);timer=null;}else start();};
  start();document.addEventListener("visibilitychange",onVisibility);
  return ()=>{cancelled=true;if(timer!==null)window.clearInterval(timer);document.removeEventListener("visibilitychange",onVisibility);};
 },[apiMode]);
 const groups=[
  {status:"received",label:"Received"},
  {status:"preparing",label:"Preparing"},
  {status:"ready",label:"Ready"},
  {status:"completed",label:"Completed"}
 ];
 const displayDate=tokenDate?new Date(tokenDate+"T00:00:00").toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric"}):"Today";
 return <div className="page token-display-page">
  <div className="page-head"><div><p className="eyebrow">RESTAURANT SERVICE</p><h2>Token display</h2><p>Customer-facing order progress for takeaway and delivery.</p></div><div className="head-actions"><span className="kitchen-live-indicator"><i/>{refreshing?"Refreshing":"Live · 5s"}</span><button type="button" className="secondary" onClick={()=>api.restaurantTokenDisplay().then(r=>{setTokens(r.items||[]);setTokenDate(r.token_date||"");setNotice("");}).catch(e=>setNotice(e.message||"Unable to refresh tokens."))}>Refresh</button></div></div>
  <div className="token-display-banner"><div><span>NOW SERVING</span><strong>{tokens.filter(token=>token.status==="ready").length}</strong><small>Orders ready for collection</small></div><div><span>IN PREPARATION</span><strong>{tokens.filter(token=>token.status==="preparing"||token.status==="received").length}</strong><small>Orders being prepared</small></div><div><span>DATE</span><strong>{displayDate}</strong><small>Active store · Today's tokens</small></div></div>
  {notice&&<div className="alert error" role="alert">{notice}</div>}
  {!apiMode?<Empty title="Live token display unavailable" text="Connect the business API to show today's order tokens."/>:loading?<div className="card"><Empty title="Loading tokens" text="Checking today's takeaway and delivery queue…"/></div>:<div className="token-display-columns">{groups.map(group=>{const items=tokens.filter(token=>token.status===group.status);return <section className={"token-display-column token-"+group.status} key={group.status}><header><div><h3>{group.label}</h3><small>{items.length} order(s)</small></div><strong>{items.length}</strong></header>{items.length?items.map(token=><article className="token-display-card" key={token.id}><strong>#{String(token.token_number).padStart(3,"0")}</strong><span>{token.order_type==="delivery"?"Delivery":"Takeaway"}</span></article>):<div className="token-display-empty">No orders</div>}</section>;})}</div>}
  <p className="kitchen-footer">This screen displays token numbers only. It refreshes every five seconds and pauses while the tab is hidden.</p>
 </div>;
}

function KitchenDisplay({apiMode}) {
 const [kots,setKots]=useState([]);
 const [loading,setLoading]=useState(true);
 const [notice,setNotice]=useState("");
 const [busyId,setBusyId]=useState("");
 const [refreshing,setRefreshing]=useState(false);

 useEffect(()=>{
  if(!apiMode){setLoading(false);setNotice("Connect the business API to load live kitchen tickets.");return;}
  let cancelled=false;
  let timer=null;
  let inFlight=false;
  const poll=async()=>{
   if(cancelled||document.visibilityState==="hidden"||inFlight)return;
   inFlight=true;
   setRefreshing(true);
   try{
    const result=await api.restaurantKitchenKots();
    if(!cancelled){setKots(result.items||[]);setNotice("");}
   }catch(error){
    if(!cancelled)setNotice(error.message||"Unable to refresh kitchen tickets.");
   }finally{
    inFlight=false;
    if(!cancelled){setLoading(false);setRefreshing(false);}
   }
  };
  const start=()=>{
   if(document.visibilityState!=="visible"||timer!==null)return;
   poll();
   timer=window.setInterval(poll,5000);
  };
  const onVisibilityChange=()=>{
   if(document.visibilityState==="hidden"){
    if(timer!==null)window.clearInterval(timer);
    timer=null;
   }else{
    start();
   }
  };
  start();
  document.addEventListener("visibilitychange",onVisibilityChange);
  return ()=>{
   cancelled=true;
   if(timer!==null)window.clearInterval(timer);
   document.removeEventListener("visibilitychange",onVisibilityChange);
  };
 },[apiMode]);

 const moveKot=async(kot,status)=>{
  setBusyId(kot.id);
  setNotice("");
  try{
   await api.updateRestaurantKotStatus(kot.id,status);
   const result=await api.restaurantKitchenKots();
   setKots(result.items||[]);
  }catch(error){
   setNotice(error.message||"Unable to update kitchen ticket.");
  }finally{
   setBusyId("");
  }
 };
 const columns=[
  {status:"new",label:"New",next:"preparing",action:"Start preparing"},
  {status:"preparing",label:"Preparing",next:"ready",action:"Mark ready"},
  {status:"ready",label:"Ready",next:"served",action:"Mark served"}
 ];
 return <div className="page kitchen-page">
  <div className="page-head">
   <div><p className="eyebrow">RESTAURANT OPERATIONS</p><h2>Kitchen display</h2><p>Live KOT queue for the active store. Tickets refresh every five seconds.</p></div>
   <div className="head-actions"><span className="kitchen-live-indicator"><i/>{refreshing?"Refreshing":"Live · 5s"}</span><button className="secondary" type="button" onClick={()=>api.restaurantKitchenKots().then(r=>setKots(r.items||[])).catch(e=>setNotice(e.message))}>Refresh now</button></div>
  </div>
  {notice&&<div className="alert error" role="alert">{notice}</div>}
  {!apiMode?<Empty title="Live kitchen unavailable" text="Connect to the restaurant API to view kitchen tickets."/>:
   loading?<div className="card"><Empty title="Loading kitchen tickets" text="Checking the active store queue…"/></div>:
   <div className="kitchen-columns">{columns.map(column=>{
    const tickets=kots.filter(kot=>kot.status===column.status);
    return <section className={"kitchen-column kitchen-column-"+column.status} key={column.status}>
     <header className="kitchen-column-head"><div><h3>{column.label}</h3><small>{tickets.length} ticket(s)</small></div><span>{tickets.length}</span></header>
     {tickets.length? tickets.map(kot=>{
      const created= new Date(kot.created_at).getTime();
      const minutes=Number.isFinite(created)?Math.max(0,Math.floor((Date.now()-created)/60000)):0;
      const items=Array.isArray(kot.items)?kot.items:[];
      return <article className={"kitchen-ticket"+(minutes>15?" overdue":"")} key={kot.id}>
       <div className="kitchen-ticket-head"><div><strong>{kot.table_number||(kot.order_type==="delivery"?"Delivery":"Takeaway")}</strong><small>{kot.order_type==="dine_in"?(kot.area||"Main"):String(kot.order_type||"takeaway").toUpperCase()+" · Token #"+(kot.token_number||"—")} · KOT {String(kot.kot_number).padStart(3,"0")}</small>{kot.customer_name&&<small>{kot.customer_name} · {kot.customer_phone}</small>}</div><span className={"kitchen-age"+(minutes>15?" overdue":"")}>{minutes} min</span></div>
       <span className={"kitchen-kind"+(kot.kind==="cancellation"?" cancellation":"")}>{kot.kind==="cancellation"?"Cancellation":"Items"}</span>
       <ul>{items.map((item,index)=><li key={item.order_item_id||item.product_id||index}><span>{item.name||item.product_name||"Item"}</span><strong>× {item.quantity}</strong>{item.variant?.name&&<small>Variant: {item.variant.name}</small>}{item.addons?.length>0&&<small>Add-ons: {item.addons.map(addon=>addon.name).join(", ")}</small>}{item.note&&<small>{item.note}</small>}</li>)}</ul>
       <button className={column.status==="ready"?"primary":"secondary"} type="button" disabled={busyId===kot.id} onClick={()=>moveKot(kot,column.next)}>{busyId===kot.id?"Updating…":column.action}</button>
      </article>;
     }):<div className="kitchen-empty">No {column.label.toLowerCase()} tickets</div>}
    </section>;
   })}</div>}
  <p className="kitchen-footer">Polling automatically pauses while this browser tab is hidden.</p>
 </div>;
}

const RESTAURANT_PERMISSION_OPTIONS = [
 ["billing","Billing"],
 ["customers","Customers"],
 ["inventory","Inventory"],
 ["tables","Tables"],
 ["kitchen","Kitchen"],
 ["reports","Reports"]
];

function Settings({data,setData,settings,setSettings,apiMode,onLogout,currentUser,teamRefresh,onBusinessModeChanged}){
 const [form,setForm]=useState(settings),[savedForm,setSavedForm]=useState(settings),[notice,setNotice]=useState(""),[users,setUsers]=useState([]),[importType,setImportType]=useState("products"),[importRows,setImportRows]=useState([]),[importName,setImportName]=useState(""),[importResult,setImportResult]=useState(null);
 const [businessModeDialogOpen,setBusinessModeDialogOpen]=useState(false),[pendingBusinessMode,setPendingBusinessMode]=useState(normalizeBusinessMode(currentUser?.business_mode??settings.business_mode)),[businessModeBusy,setBusinessModeBusy]=useState(false);
 const currentBusinessMode=normalizeBusinessMode(currentUser?.business_mode??settings.business_mode);
 useEffect(()=>setPendingBusinessMode(currentBusinessMode),[currentBusinessMode]);
 const hasUnsavedChanges=Object.keys(form).some(key=>String(form[key]??"")!==String(savedForm[key]??""));
 const gstSettingsChanged=Boolean(form.gst_enabled)!==Boolean(savedForm.gst_enabled)||String(form.tax_mode||"exclusive")!==String(savedForm.tax_mode||"exclusive")||String(form.tax_registration_number||"")!==String(savedForm.tax_registration_number||"");
 useEffect(()=>{if(apiMode&&currentUser?.role==="owner"){api.users().then(r=>setUsers(r.items)).catch(()=>{});}},[apiMode,currentUser?.role,teamRefresh]);
 const saveBusinessMode=async()=>{
  if(pendingBusinessMode===currentBusinessMode){setBusinessModeDialogOpen(false);return;}
  setBusinessModeBusy(true);
  try{
   await api.updateBusinessMode(pendingBusinessMode);
   await onBusinessModeChanged();
   const label=pendingBusinessMode==="restaurant"?"Restaurant":"Retail";
   setNotice("Business mode updated to "+label+".");
   notifyUser("Business mode updated to "+label+".");
   setBusinessModeDialogOpen(false);
  }catch(error){setNotice(error.message||"Unable to update business mode.");}
  finally{setBusinessModeBusy(false);}
 };
 const saveSettings=async()=>{try{if(form.gst_enabled){const taxNumber=String(form.tax_registration_number||"").trim().toUpperCase();if(!taxNumber){setNotice(form.country_code==="IN"?"Enter your GSTIN to enable GST.":"Enter your tax registration number to enable tax calculation.");return;}if(form.country_code==="IN"&&!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(taxNumber)){setNotice("Enter a valid 15-character GSTIN.");return;}form.tax_registration_number=taxNumber;}const gstChanged=Boolean(form.gst_enabled)!==Boolean(savedForm.gst_enabled)||String(form.tax_mode||"exclusive")!==String(savedForm.tax_mode||"exclusive")||String(form.tax_registration_number||"")!==String(savedForm.tax_registration_number||"");if(apiMode){await api.updateSettings(form);const [fresh,business]=await Promise.all([api.settings(),api.businessProfile()]);const saved={...fresh.organization,...fresh.business,...business};setSettings(saved);setData(d=>({...d,settings:saved}));setForm(saved);setSavedForm(saved);}else{setSettings(form);setData(d=>({...d,settings:form}));setSavedForm({...form});}setNotice(gstChanged?"Settings saved successfully. GST changes will apply to new bills.":"Settings saved successfully.");notifyUser(gstChanged?"Settings saved · GST changes apply to new bills.":"Settings saved successfully.");}catch(e){setNotice(e.message)}};
 const readCSV=async file=>{setImportName(file.name);const text=await file.text();const lines=text.split(/\r?\n/).filter(Boolean);if(!lines.length)return;const parse=line=>{const out=[];let cur="",quote=false;for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quote&&line[i+1]==='"'){cur+='"';i++;}else quote=!quote;}else if(c===","&&!quote){out.push(cur);cur="";}else cur+=c;}out.push(cur);return out;};const headers=parse(lines[0]).map(x=>x.trim());setImportRows(lines.slice(1).map(line=>Object.fromEntries(parse(line).map((v,i)=>[headers[i],v]))));setImportResult(null)};
 const doImport=async()=>{if(!importRows.length)return setNotice("Choose a CSV file first.");try{if(!apiMode)return setNotice("Connect the API to import into the business database.");const preview=await api.importPreview({entity_type:importType,source_filename:importName,rows:importRows});if(preview.invalid_rows)return setImportResult(preview);const result=await api.importCommit({entity_type:importType,source_filename:importName,rows:importRows});setImportResult(result);setNotice("Import completed.");const p=await api.products();const c=await api.customers();const sp=await api.suppliers();setData(d=>({...d,products:p.items,customers:c.items,suppliers:sp.items}));}catch(e){setNotice(e.message)}};
 return <div className="page"><div className="page-head"><div><p className="eyebrow">CONTROL CENTER</p><h2>Settings</h2><p>Business identity, regional rules, data tools and security.</p></div><button className="secondary" onClick={onLogout}>Sign out</button></div>{notice&&<div className="settings-toast" role="status">{notice}</div>}<div className="settings-sections"><section className="card"><div className="settings-card-heading"><div><span className="settings-kicker">BUSINESS PROFILE</span><h3>Business & regional</h3><p>Set up your store identity and local preferences.</p></div><span className="settings-heading-icon">⌘</span></div><div className="form-grid"><Field label="Business name" value={form.name||""} onChange={e=>setForm({...form,name:e.target.value})}/><Field label="Country code" value={form.country_code||"IN"} onChange={e=>setForm({...form,country_code:e.target.value.toUpperCase()})}/><Field label="Currency code" value={form.currency_code||"INR"} onChange={e=>setForm({...form,currency_code:e.target.value.toUpperCase()})}/><Field label="Timezone" value={form.timezone||"Asia/Kolkata"} onChange={e=>setForm({...form,timezone:e.target.value})}/><Field label="Invoice prefix" value={form.invoice_prefix||"INV"} onChange={e=>setForm({...form,invoice_prefix:e.target.value})}/><Field label="Tax mode"><select value={form.tax_mode||"exclusive"} onChange={e=>setForm({...form,tax_mode:e.target.value})}><option value="exclusive">Tax exclusive</option><option value="inclusive">Tax inclusive</option></select></Field></div><div className={"gst-control-card "+(form.gst_enabled?"is-enabled":"")}><div className="gst-control-top"><div className="gst-icon">%</div><div className="gst-control-copy"><strong>GST / Sales tax</strong><span>{form.gst_enabled?"Tax calculation is enabled for this business":"Turn on only if your business is tax registered"}</span></div><button type="button" className={"switch-control "+(form.gst_enabled?"on":"")} role="switch" aria-checked={Boolean(form.gst_enabled)} aria-label="Enable GST / sales tax" onClick={()=>setForm({...form,gst_enabled:!form.gst_enabled})}><span/></button></div>{form.gst_enabled&&<div className="gst-registration-fields"><div className="gst-enabled-label"><span className="gst-status-dot"/>GST is enabled <small>Registration details required</small></div><Field label={form.country_code==="IN"?"GSTIN (15 characters)":"Tax registration number"} value={form.tax_registration_number||""} placeholder={form.country_code==="IN"?"e.g. 33ABCDE1234F1Z5":"Enter tax registration number"} onChange={e=>setForm({...form,tax_registration_number:e.target.value.toUpperCase().replace(/\\s/g,"")})}/><p className="gst-helper">Your bills will calculate tax using each product’s tax rate. You can switch this off any time; past invoices keep their saved tax details.</p></div>}</div><div className="settings-bottom-row"><label className="check-row"><input type="checkbox" checked={Boolean(form.negative_stock_allowed)} onChange={e=>setForm({...form,negative_stock_allowed:e.target.checked})}/><span>Allow negative stock</span></label><button className="primary" onClick={saveSettings}>Save settings</button></div>{hasUnsavedChanges&&<div className="settings-unsaved-notice" role="status"><strong>Unsaved changes</strong><span>{gstSettingsChanged?"GST toggle, tax mode or GSTIN changes are not active yet. Click Save settings to apply them to new bills.":"Your settings changes are not saved yet. Click Save settings to apply them."}</span></div>}</section><section className="card"><h3>Operational controls</h3><div className="settings-list"><div><strong>Authentication</strong><small>Access tokens, refresh sessions and role-based API authorization.</small></div><div><strong>Audit trail</strong><small>Core financial and configuration mutations are recorded with actor and timestamp.</small></div><div><strong>Invoice delivery</strong><small>Print/share can work locally. WhatsApp, email and SMS adapters require provider credentials.</small></div><div><strong>Compliance</strong><small>Tax data is stored as transaction snapshots. Country-specific statutory integrations are enabled only with authoritative providers.</small></div><div><strong>Offline sync</strong><small>Queued operations can be reconciled through the API when connectivity returns.</small></div></div></section></div>{apiMode&&currentUser?.role==="owner"&&<section className="card business-mode-card"><div className="settings-card-heading"><div><span className="settings-kicker">ORGANIZATION CONFIGURATION</span><h3>Business mode</h3><p>Choose the operating mode for this organization.</p></div><span className="settings-heading-icon">◈</span></div><div className="business-mode-current"><small>Current organization mode</small><strong>{currentBusinessMode==="restaurant"?"Restaurant":"Retail"}</strong></div><p className="business-mode-description">Retail keeps its existing modules. Restaurant mode adds the Tables floor, table orders and KOT workflows introduced in Phase 1A.</p><button type="button" className="secondary" onClick={()=>{setPendingBusinessMode(currentBusinessMode);setBusinessModeDialogOpen(true);}}>Change business mode</button></section>}{businessModeDialogOpen&&<Modal title="Confirm business mode change" onClose={()=>{if(!businessModeBusy)setBusinessModeDialogOpen(false);}}><div className="business-mode-dialog"><p>Select the organization mode to apply. This changes module availability only; existing products, invoices, stock, tax records and customer data are not converted or deleted.</p><label className={"business-mode-option"+(pendingBusinessMode==="retail"?" selected":"")}><input type="radio" name="business-mode" value="retail" checked={pendingBusinessMode==="retail"} onChange={()=>setPendingBusinessMode("retail")}/><span><strong>Retail</strong><small>Standard retail business mode.</small></span></label><label className={"business-mode-option"+(pendingBusinessMode==="restaurant"?" selected":"")}><input type="radio" name="business-mode" value="restaurant" checked={pendingBusinessMode==="restaurant"} onChange={()=>setPendingBusinessMode("restaurant")}/><span><strong>Restaurant</strong><small>Restaurant tables, dine-in orders and kitchen tickets. Billing is handled in a later phase.</small></span></label><div className="modal-actions"><button type="button" className="secondary" onClick={()=>setBusinessModeDialogOpen(false)} disabled={businessModeBusy}>Cancel</button><button type="button" className="primary" onClick={saveBusinessMode} disabled={businessModeBusy||pendingBusinessMode===currentBusinessMode}>{businessModeBusy?"Updating…":"Confirm change"}</button></div></div></Modal>}<section className="card form-card"><h3>Import data</h3><small>CSV import is validated before database insertion. No external service is required.</small><div className="form-grid three" style={{marginTop:12}}><Field label="Data type"><select value={importType} onChange={e=>setImportType(e.target.value)}><option value="products">Products</option><option value="customers">Customers</option><option value="suppliers">Suppliers</option></select></Field><Field label="CSV file"><input type="file" accept=".csv,text/csv" onChange={e=>e.target.files?.[0]&&readCSV(e.target.files[0])}/></Field><div className="import-row-count"><span className="field-label">Rows</span><strong>{importRows.length}</strong></div></div>{importResult&&<div className="alert">{importResult.invalid_rows?"Validation found "+importResult.invalid_rows+" invalid row(s). No commit was made.":(importResult.valid_rows||0)+" row(s) imported successfully."}</div>}<button className="primary" onClick={doImport}>Validate & Import</button></section>{users.length>0&&<section className="card"><div className="section-title"><div><h3>Users & roles</h3><small>Only Super Admin has full access. Normal User can access Billing, Customers and Inventory.</small></div></div><div className="table-wrap"><table><thead><tr><th>User</th><th>Email</th><th>Access level</th><th>Modules</th><th>Status</th></tr></thead><tbody>{users.map(u=><tr key={u.id}><td>{u.display_name}</td><td>{u.email}</td><td><select className="role-select" value={u.role==="owner"?"owner":"cashier"} disabled={u.id===currentUser?.id} onChange={e=>setUsers(x=>x.map(y=>y.id===u.id?{...y,pendingRole:e.target.value}:y))}><option value="owner">Super Admin · Full access</option><option value="cashier">Normal User</option></select>{u.pendingRole&&u.pendingRole!==(u.role==="owner"?"owner":"cashier")&&<button type="button" className="secondary role-save-button" onClick={async()=>{try{await api.updateUserRole(u.id,u.pendingRole);setUsers(x=>x.map(y=>y.id===u.id?{...y,role:y.pendingRole||y.role,pendingRole:undefined}:y));setNotice(u.pendingRole==="owner"?"Super Admin access granted.":"Normal User access applied.");}catch(err){setNotice(err.message||"Unable to update role.");}}}>Update Role</button>}</td><td>{u.role==="owner"?<span className="permission-chip all">All modules</span>:currentBusinessMode==="restaurant"?<div className="restaurant-permission-editor"><div className="permission-checkbox-grid">{RESTAURANT_PERMISSION_OPTIONS.map(([permission,label])=><label key={permission} className="permission-check"><input type="checkbox" checked={(u.pendingPermissions||u.permissions||["billing","customers","inventory"]).includes(permission)} disabled={!u.is_active} onChange={e=>setUsers(rows=>rows.map(row=>row.id===u.id?{...row,pendingPermissions:(row.pendingPermissions||row.permissions||["billing","customers","inventory"]).filter(value=>value!==permission).concat(e.target.checked?[permission]:[])}:row))}/><span>{label}</span></label>)}</div>{u.pendingPermissions&&JSON.stringify([...u.pendingPermissions].sort())!==JSON.stringify([...(u.permissions||["billing","customers","inventory"])].sort())&&<button type="button" className="secondary role-save-button" onClick={async()=>{try{const saved=await api.updateUserPermissions(u.id,u.pendingPermissions);setUsers(rows=>rows.map(row=>row.id===u.id?{...row,permissions:saved.permissions,pendingPermissions:undefined}:row));setNotice("Restaurant staff permissions updated.");}catch(err){setNotice(err.message||"Unable to update staff permissions.");}}}>Save permissions</button>}</div>:<div className="permission-chips">{(u.permissions||["billing","customers","inventory"]).map(p=><span key={p} className="permission-chip">{p==="billing"?"Billing":p==="customers"?"Customers":p==="inventory"?"Inventory":p}</span>)}</div>}</td><td><span className={u.is_active?"status-pill active":"status-pill"}>{u.is_active?"Active":"Inactive"}</span></td></tr>)}</tbody></table></div></section>}</div>
}


function downloadCSV(rows,name){if(!rows.length)return;const keys=[...new Set(rows.flatMap(x=>Object.keys(x)))].filter(k=>rows.some(r=>r[k]!==null&&typeof r[k]!=="object"));const quote=v=>{const s=String(v??"");return /[",\r\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;};const csv=[keys.map(quote).join(","),...rows.map(r=>keys.map(k=>quote(r[k])).join(","))].join("\r\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([csv],{type:"text/csv"}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)}

function csvField(row,...names){const keys=Object.keys(row||{});for(const name of names){const key=keys.find(k=>k.toLowerCase().replace(/[\\s_-]/g,"")===name.toLowerCase().replace(/[\\s_-]/g,""));if(key!==undefined&&String(row[key]??"").trim()!=="")return String(row[key]).trim();}return "";}
function parseCSVText(text){
 const rows=[];let row=[],cell="",quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);if(row.some(v=>v.trim()!==""))rows.push(row);row=[];cell="";}else cell+=ch;}
 row.push(cell);if(row.some(v=>v.trim()!==""))rows.push(row);if(rows.length<2)return [];
 const headers=rows[0].map(v=>v.trim().replace(/^\uFEFF/,""));
 return rows.slice(1).map(values=>Object.fromEntries(headers.map((h,i)=>[h,(values[i]||"").trim()])));
}
function CsvTools({rows=[],filename,onImport,importLabel="Import CSV",exportLabel="Export CSV"}){
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 const handleFile=async e=>{const file=e.target.files?.[0];if(!file)return;setBusy(true);setMessage("");try{const records=parseCSVText(await file.text());if(!records.length)throw new Error("CSV must include a header row and at least one data row.");const result=await onImport(records,file.name);setMessage(result||("Processed "+records.length+" CSV row(s)."));}catch(err){setMessage(err.message||"CSV import failed.");}finally{setBusy(false);e.target.value="";}};
 return <div className="csv-tools">{onImport&&<label className={"secondary csv-import-label"+(busy?" is-busy":"")}>{busy?"Importing…":importLabel}<input type="file" accept=".csv,text/csv" disabled={busy} onChange={handleFile}/></label>}{rows&&<button type="button" className="secondary" onClick={()=>downloadCSV(rows,filename||"export.csv")}>{exportLabel}</button>}{message&&<small className="csv-tools-message" role="status">{message}</small>}</div>
}

function AddUserModal({onClose,onCreated}){
 const [form,setForm]=useState({display_name:"",email:"",password:""}),[busy,setBusy]=useState(false),[error,setError]=useState(""),[created,setCreated]=useState(null),[copied,setCopied]=useState(false);
 const submit=async e=>{e.preventDefault();setError("");if(!form.display_name.trim()||!form.email.trim()||form.password.length<8){setError("Enter the staff name, valid email, and a password with at least 8 characters.");return;}setBusy(true);try{const user=await api.createUser({display_name:form.display_name.trim(),email:form.email.trim(),password:form.password});setCreated({...user,plainPassword:form.password});}catch(err){setError(err.message||"Unable to create user.");}finally{setBusy(false);}};
 const copyDetails=async()=>{const text="Puravigal POS login\nEmail: "+created.email+"\nPassword: "+created.plainPassword;try{await navigator.clipboard.writeText(text);setCopied(true);}catch{setError("Copy was blocked by your browser. Copy the email and password manually.");}};
 return <Modal title={created?"User created successfully":"Add a staff user"} onClose={onClose}>{created?<div className="add-user-success"><div className="add-user-success-icon">✓</div><h3>{created.display_name} is ready to sign in</h3><p>Share these login details privately. This account is linked to your business and can access Billing, Customers and Inventory.</p><div className="credential-summary"><span>Email</span><strong>{created.email}</strong><span>Password</span><strong>{created.plainPassword}</strong><span>Access</span><strong>Billing · Customers · Inventory</strong></div>{error&&<div className="alert error">{error}</div>}<div className="modal-actions"><button className="secondary" onClick={copyDetails}>{copied?"Copied login details":"Copy login details"}</button><button className="primary" onClick={onCreated}>Done</button></div></div>:<form onSubmit={submit} className="add-user-form"><p className="add-user-intro">Create a login for your staff. They do not need to sign up or enter an invite code.</p>{error&&<div className="alert error" role="alert">{error}</div>}<Field label="Staff name" value={form.display_name} autoComplete="name" required onChange={e=>setForm({...form,display_name:e.target.value})}/><Field label="Email / username" type="email" value={form.email} autoComplete="email" required onChange={e=>setForm({...form,email:e.target.value})}/><Field label="Password (minimum 8 characters)" type="password" value={form.password} autoComplete="new-password" minLength={8} required onChange={e=>setForm({...form,password:e.target.value})}/><div className="staff-access-preview"><strong>Staff access</strong><div className="permission-chips"><span className="permission-chip">Billing</span><span className="permission-chip">Customers</span><span className="permission-chip">Inventory</span></div><small>Products, purchases, suppliers, reports and business settings remain restricted.</small></div><div className="modal-actions"><button type="button" className="secondary" onClick={onClose} disabled={busy}>Cancel</button><button type="submit" className="primary" disabled={busy}>{busy?"Creating user…":"Create user"}</button></div></form>}</Modal>;
}



function RestaurantInventoryRecipes({apiMode,products,settings}) {
 const [materials,setMaterials]=useState([]),[recipes,setRecipes]=useState([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const [materialForm,setMaterialForm]=useState({name:"",unit_code:"g",low_stock_threshold:"0"});
 const [stockForm,setStockForm]=useState({material_id:"",quantity:"",reason:"Opening stock"});
 const [selectedProduct,setSelectedProduct]=useState(products[0]?.id||"");
 const [recipeItems,setRecipeItems]=useState([]);
 const refresh=async()=>{
  if(!apiMode){setNotice("Connect to the live API to manage restaurant raw materials and recipes.");return;}
  const [m,r]=await Promise.all([api.restaurantRawMaterials(),api.restaurantProductRecipes()]);
  setMaterials(m.items||[]);setRecipes(r.items||[]);
  if(!stockForm.material_id&&m.items?.length)setStockForm(v=>({...v,material_id:m.items[0].id}));
 };
 useEffect(()=>{refresh().catch(e=>setNotice(e.message));},[apiMode]);
 useEffect(()=>{
  const recipe=recipes.find(item=>item.product_id===selectedProduct);
  setRecipeItems((recipe?.items||[]).map(item=>({raw_material_id:item.raw_material_id,quantity_per_product:String(item.quantity_per_product)})));
 },[selectedProduct,recipes]);
 const createMaterial=async e=>{
  e.preventDefault();if(!materialForm.name.trim())return;
  setBusy(true);try{
   await api.createRestaurantRawMaterial({...materialForm,low_stock_threshold:Number(materialForm.low_stock_threshold),idempotency_key:crypto.randomUUID()});
   setMaterialForm({name:"",unit_code:"g",low_stock_threshold:"0"});await refresh();setNotice("Raw material created.");
  }catch(error){setNotice(error.message)}finally{setBusy(false);}
 };
 const stockIn=async e=>{
  e.preventDefault();setBusy(true);try{
   await api.stockInRestaurantRawMaterial(stockForm.material_id,{quantity:Number(stockForm.quantity),reason:stockForm.reason,idempotency_key:crypto.randomUUID()});
   setStockForm(v=>({...v,quantity:""}));await refresh();setNotice("Stock added.");
  }catch(error){setNotice(error.message)}finally{setBusy(false);}
 };
 const saveRecipe=async e=>{
  e.preventDefault();setBusy(true);try{
   const current=recipes.find(item=>item.product_id===selectedProduct);
   await api.saveRestaurantProductRecipe(selectedProduct,{
    version:Number(current?.version||0),
    items:recipeItems.filter(item=>item.raw_material_id&&Number(item.quantity_per_product)>0).map(item=>({...item,quantity_per_product:Number(item.quantity_per_product)})),
    idempotency_key:crypto.randomUUID()
   });
   await refresh();setNotice("Recipe saved."); 
  }catch(error){setNotice(error.message)}finally{setBusy(false);}
 };
 const addIngredient=()=>setRecipeItems(v=>[...v,{raw_material_id:materials[0]?.id||"",quantity_per_product:""}]);
 const updateIngredient=(index,key,value)=>setRecipeItems(v=>v.map((item,i)=>i===index?{...item,[key]:value}:item));
 return <div className="page">
  <div className="page-head"><div><p className="eyebrow">RESTAURANT INVENTORY</p><h2>Recipes & raw materials</h2><p>Track ingredient stock and define what each menu item consumes.</p></div><button className="secondary" onClick={()=>refresh().catch(e=>setNotice(e.message))}>Refresh</button></div>
  {notice&&<div className="alert" role="status">{notice}</div>}
  {!apiMode&&<div className="alert">Live API connection is required. Demo mode does not save ingredient stock or deduct recipes.</div>}
  <div className="stats-grid"><Stat label="Raw materials" value={materials.length} sub="Active ingredients"/><Stat label="Low stock" value={materials.filter(m=>m.low_stock).length} sub="At or below threshold"/><Stat label="Recipes" value={recipes.filter(r=>r.items?.length).length} sub="Menu items with ingredients"/></div>
  <section className="card form-card"><h3>Add raw material</h3><form onSubmit={createMaterial}><div className="form-grid"><Field label="Material name" value={materialForm.name} onChange={e=>setMaterialForm(v=>({...v,name:e.target.value}))}/><Field label="Unit"><select value={materialForm.unit_code} onChange={e=>setMaterialForm(v=>({...v,unit_code:e.target.value}))}><option value="g">Gram (g)</option><option value="kg">Kilogram (kg)</option><option value="ml">Millilitre (ml)</option><option value="l">Litre (l)</option><option value="pcs">Pieces (pcs)</option></select></Field><Field label="Low-stock threshold" type="number" min="0" step="0.0001" value={materialForm.low_stock_threshold} onChange={e=>setMaterialForm(v=>({...v,low_stock_threshold:e.target.value}))}/></div><button className="primary" disabled={busy||!apiMode}>Save raw material</button></form></section>
  <section className="card form-card"><h3>Stock in</h3><form onSubmit={stockIn}><div className="form-grid"><Field label="Raw material"><select value={stockForm.material_id} onChange={e=>setStockForm(v=>({...v,material_id:e.target.value}))}>{materials.map(m=><option key={m.id} value={m.id}>{m.name} ({m.unit_code})</option>)}</select></Field><Field label="Quantity received" type="number" min="0.0001" step="0.0001" value={stockForm.quantity} onChange={e=>setStockForm(v=>({...v,quantity:e.target.value}))}/><Field label="Reason" value={stockForm.reason} onChange={e=>setStockForm(v=>({...v,reason:e.target.value}))}/></div><button className="primary" disabled={busy||!apiMode||!stockForm.material_id||Number(stockForm.quantity)<=0}>Add stock</button></form></section>
  <section className="card"><div className="section-title"><div><h3>Raw material stock</h3><small>Balances are scoped to the active store.</small></div></div>{materials.length?<div className="table-wrap"><table><thead><tr><th>Material</th><th>Available</th><th>Low-stock threshold</th><th>Status</th></tr></thead><tbody>{materials.map(m=><tr key={m.id}><td><strong>{m.name}</strong></td><td>{Number(m.stock).toFixed(4)} {m.unit_code}</td><td>{Number(m.low_stock_threshold).toFixed(4)} {m.unit_code}</td><td>{m.low_stock?<span className="warning">Low stock</span>:<span className="success">Healthy</span>}</td></tr>)}</tbody></table></div>:<Empty title="No raw materials" text="Add ingredients such as rice, milk, flour or oil above."/>}</section>
  <section className="card form-card"><h3>Product recipes</h3><p>Select a menu product and set the ingredient quantity used for one sold unit.</p><form onSubmit={saveRecipe}><Field label="Menu product"><select value={selectedProduct} onChange={e=>setSelectedProduct(e.target.value)}>{products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
   {recipeItems.map((item,index)=><div className="form-grid three" key={index}><Field label="Raw material"><select value={item.raw_material_id} onChange={e=>updateIngredient(index,"raw_material_id",e.target.value)}>{materials.map(m=><option key={m.id} value={m.id}>{m.name} ({m.unit_code})</option>)}</select></Field><Field label="Quantity per product" type="number" min="0.0001" step="0.0001" value={item.quantity_per_product} onChange={e=>updateIngredient(index,"quantity_per_product",e.target.value)}/><button type="button" className="text-button" onClick={()=>setRecipeItems(v=>v.filter((_,i)=>i!==index))}>Remove</button></div>)}
   <div className="modal-form-actions"><button type="button" className="secondary" disabled={!materials.length} onClick={addIngredient}>Add ingredient</button><button className="primary" disabled={busy||!apiMode||!selectedProduct}>Save recipe</button></div>
  </form></section>
 </div>;
}

function RestaurantReservations({apiMode}) {
 const [reservations,setReservations]=useState([]);
 const [tables,setTables]=useState([]);
 const [date,setDate]=useState(()=>{const now=new Date();return new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);});
 const [filter,setFilter]=useState("active");
 const [form,setForm]=useState({table_id:"",customer_name:"",customer_phone:"",reservation_date:"",starts_at:"",ends_at:"",party_size:2,notes:""});
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[error,setError]=useState("");
 const load=async()=>{
  const [r,t]=await Promise.all([api.restaurantReservations({reservation_date:date}),api.restaurantTables()]);
  setReservations(r.items||[]);setTables(t.items||[]);
 };
 useEffect(()=>{if(!apiMode)return;let live=true;Promise.all([api.restaurantReservations({reservation_date:date}),api.restaurantTables()]).then(([r,t])=>{if(live){setReservations(r.items||[]);setTables(t.items||[]);}}).catch(e=>{if(live)setError(e.message||"Unable to load reservations.");});return()=>{live=false;};},[apiMode,date]);
 const create=async e=>{
  e.preventDefault();setBusy(true);setError("");setNotice("");
  try{
   await api.createRestaurantReservation({...form,table_id:form.table_id||null,party_size:Number(form.party_size),idempotency_key:uid()});
   setNotice("Reservation created successfully.");setForm(v=>({...v,customer_name:"",customer_phone:"",notes:""}));await load();
  }catch(e){setError(e.message||"Unable to create reservation.");}finally{setBusy(false);}
 };
 const update=async (reservation,status)=>{
  setBusy(true);setError("");setNotice("");
  try{await api.updateRestaurantReservationStatus(reservation.id,{status,version:reservation.version});await load();setNotice("Reservation updated.");}
  catch(e){setError(e.message||"Unable to update reservation.");}finally{setBusy(false);}
 };
 const visible=reservations.filter(r=>filter==="all"||filter==="active"?filter==="all"||["confirmed","seated"].includes(r.status):r.status===filter);
 const fmt=time=>String(time||"").slice(0,5);
 if(!apiMode)return <div className="page"><h2>Reservations</h2><div className="alert">Connect the restaurant API to manage reservations.</div></div>;
 return <div className="page">
  <div className="page-head"><div><p className="eyebrow">RESTAURANT SERVICE</p><h2>Reservations</h2><p>Manage guest bookings, table assignments and arrival status.</p></div><button type="button" className="secondary" onClick={()=>load().catch(e=>setError(e.message))}>Refresh</button></div>
  {error&&<div className="alert error" role="alert">{error}</div>}{notice&&<div className="alert" role="status">{notice}</div>}
  <section className="card form-card"><h3>New reservation</h3><form onSubmit={create}><div className="form-grid">
   <Field label="Guest name"><input required maxLength="120" value={form.customer_name} onChange={e=>setForm(v=>({...v,customer_name:e.target.value}))}/></Field>
   <Field label="Phone number"><input required maxLength="40" value={form.customer_phone} onChange={e=>setForm(v=>({...v,customer_phone:e.target.value}))}/></Field>
   <Field label="Date"><input type="date" required min={date} value={form.reservation_date} onChange={e=>setForm(v=>({...v,reservation_date:e.target.value}))}/></Field>
   <Field label="Start time"><input type="time" required value={form.starts_at} onChange={e=>setForm(v=>({...v,starts_at:e.target.value}))}/></Field>
   <Field label="End time"><input type="time" required value={form.ends_at} onChange={e=>setForm(v=>({...v,ends_at:e.target.value}))}/></Field>
   <Field label="Party size"><input type="number" min="1" max="100" required value={form.party_size} onChange={e=>setForm(v=>({...v,party_size:e.target.value}))}/></Field>
   <Field label="Table (optional)"><select value={form.table_id} onChange={e=>setForm(v=>({...v,table_id:e.target.value}))}><option value="">Assign later</option>{tables.map(t=><option key={t.id} value={t.id}>{t.table_number} · {t.area} · {t.capacity} seats</option>)}</select></Field>
   <Field label="Notes"><input maxLength="500" value={form.notes} onChange={e=>setForm(v=>({...v,notes:e.target.value}))}/></Field>
  </div><div className="modal-form-actions"><button className="primary" disabled={busy}>{busy?"Saving…":"Create reservation"}</button></div></form></section>
  <section className="card"><div className="reservation-toolbar"><h3>Reservation schedule</h3><div className="reservation-filters"><Field label="Date"><input type="date" value={date} onChange={e=>setDate(e.target.value)}/></Field><Field label="Status"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="active">Active</option><option value="all">All statuses</option><option value="confirmed">Confirmed</option><option value="seated">Seated</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="no_show">No-show</option></select></Field></div></div>
  {visible.length?<div className="restaurant-reservation-list">{visible.map(r=><article className="reservation-row" key={r.id}><div className="reservation-time"><strong>{fmt(r.starts_at)}</strong><span>{fmt(r.ends_at)}</span></div><div className="reservation-guest"><strong>{r.customer_name}</strong><small>{r.customer_phone} · {r.party_size} guest(s)</small><small>{r.table_number?"Table "+r.table_number+" · "+r.area:"Table not assigned"}{r.notes?" · "+r.notes:""}</small></div><div className="reservation-status"><span className={"reservation-pill status-"+r.status}>{r.status.replace("_"," ")}</span>{r.status==="confirmed"&&<button type="button" className="secondary" disabled={busy} onClick={()=>update(r,"seated")}>Seat guest</button>}{r.status==="seated"&&<button type="button" className="secondary" disabled={busy} onClick={()=>update(r,"completed")}>Complete</button>}{r.status==="confirmed"&&<><button type="button" className="text-button" disabled={busy} onClick={()=>update(r,"no_show")}>No-show</button><button type="button" className="text-button" disabled={busy} onClick={()=>update(r,"cancelled")}>Cancel</button></>}</div></article>)}</div>:<Empty title="No reservations" text="No reservations match this date and status filter."/>}</section>
 </div>;
}

function RestaurantOrders({apiMode,onOpenOrder}) {
 const [orders,setOrders]=useState([]),[notice,setNotice]=useState(""),[busy,setBusy]=useState(false);
 const [filters,setFilters]=useState({status:"open",order_type:"",from_date:"",to_date:"",search:""});
 const [form,setForm]=useState({order_type:"takeaway",customer_name:"",customer_phone:"",delivery_address:""});
 const load=async()=>{const result=await api.restaurantOrders(filters);setOrders(result.items||[]);};
 useEffect(()=>{if(!apiMode)return;let live=true;api.restaurantOrders(filters).then(r=>{if(live)setOrders(r.items||[]);}).catch(e=>{if(live)setNotice(e.message||"Unable to load orders.");});return()=>{live=false;};},[apiMode,filters]);
 const create=async e=>{e.preventDefault();setBusy(true);setNotice("");try{const result=await api.createRestaurantOrder({...form,delivery_address:form.order_type==="delivery"?form.delivery_address:null,idempotency_key:uid()});await load();setForm({order_type:"takeaway",customer_name:"",customer_phone:"",delivery_address:""});onOpenOrder(result.order.id);}catch(e){setNotice(e.message||"Unable to create order.");}finally{setBusy(false);}};
 if(!apiMode)return <div className="page"><h2>Takeaway & delivery</h2><div className="alert">Connect the restaurant API to manage orders.</div></div>;
 return <div className="page"><div className="page-head"><div><p className="eyebrow">RESTAURANT SERVICE</p><h2>Takeaway & delivery</h2><p>Create a no-table order and continue with the regular menu, KOT, billing and payment flow.</p></div><button className="secondary" type="button" onClick={()=>load().catch(e=>setNotice(e.message))}>Refresh</button></div>
 {notice&&<div className="alert" role="status">{notice}</div>}
 <section className="card form-card"><h3>New order</h3><form onSubmit={create}><div className="form-grid">
 <Field label="Order type"><select value={form.order_type} onChange={e=>setForm(v=>({...v,order_type:e.target.value}))}><option value="takeaway">Takeaway</option><option value="delivery">Delivery</option></select></Field>
 <Field label="Customer name"><input required maxLength="120" value={form.customer_name} onChange={e=>setForm(v=>({...v,customer_name:e.target.value}))}/></Field>
 <Field label="Customer phone"><input required maxLength="40" value={form.customer_phone} onChange={e=>setForm(v=>({...v,customer_phone:e.target.value}))}/></Field>
 {form.order_type==="delivery"&&<Field label="Delivery address"><input required maxLength="500" value={form.delivery_address} onChange={e=>setForm(v=>({...v,delivery_address:e.target.value}))}/></Field>}
 </div><div className="modal-form-actions"><button className="primary" disabled={busy}>{busy?"Creating…":"Create and add items"}</button></div></form></section>
 <section className="card"><h3>Orders</h3><div className="form-grid">
 <Field label="Status"><select value={filters.status} onChange={e=>setFilters(v=>({...v,status:e.target.value}))}><option value="">All</option><option value="open">Open</option><option value="billed">Billed</option><option value="closed">Closed</option><option value="cancelled">Cancelled</option></select></Field>
 <Field label="Order type"><select value={filters.order_type} onChange={e=>setFilters(v=>({...v,order_type:e.target.value}))}><option value="">All</option><option value="takeaway">Takeaway</option><option value="delivery">Delivery</option><option value="dine_in">Dine-in</option></select></Field>
 <Field label="From"><input type="date" value={filters.from_date} onChange={e=>setFilters(v=>({...v,from_date:e.target.value}))}/></Field>
 <Field label="To"><input type="date" value={filters.to_date} onChange={e=>setFilters(v=>({...v,to_date:e.target.value}))}/></Field>
 <Field label="Customer, phone or token"><input value={filters.search} maxLength="100" onChange={e=>setFilters(v=>({...v,search:e.target.value}))}/></Field>
 </div>{orders.length?<div className="restaurant-order-list">{orders.map(o=><div className="list-row" key={o.id}><div><strong>{o.order_type==="delivery"?"Delivery":o.order_type==="takeaway"?"Takeaway":"Dine-in"} · {o.token_number?"Token #"+o.token_number:"Table "+(o.table_number||"")}</strong><small>{o.customer_name||"Walk-in"} · {o.customer_phone||"—"}</small><small>{o.status} · {o.item_count} item(s) · {new Date(o.created_at).toLocaleString()}</small>{o.delivery_address&&<small>{o.delivery_address}</small>}</div><button type="button" className="secondary" onClick={()=>onOpenOrder(o.id)}>Open order</button></div>)}</div>:<Empty title="No orders found" text="Create a takeaway or delivery order, or adjust the filters."/>}</section></div>;
}

function Tables({products,customers,settings,apiMode,currentUser,initialOrderId,onOrderConsumed,onOrderClosed}){
 const [tables,setTables]=useState([]),[table,setTable]=useState(null),[order,setOrder]=useState(null),[items,setItems]=useState([]),[kots,setKots]=useState([]),[ticket,setTicket]=useState(null),[isServiceOrder,setIsServiceOrder]=useState(false);
 const [notice,setNotice]=useState(""),[busy,setBusy]=useState(false),[customerId,setCustomerId]=useState("");
 const [tableOperation,setTableOperation]=useState(""),[operationTargetId,setOperationTargetId]=useState("");
 const [form,setForm]=useState({table_number:"",capacity:2,area:"Main",sort_order:0}),[editId,setEditId]=useState(null),[showForm,setShowForm]=useState(false),[paper,setPaper]=useState("58mm");
 const [invoicePreview,setInvoicePreview]=useState(null),[paymentAmount,setPaymentAmount]=useState(""),[paymentMethod,setPaymentMethod]=useState("cash"),[paymentReference,setPaymentReference]=useState("");
 const [billDiscountType,setBillDiscountType]=useState("fixed"),[billDiscountValue,setBillDiscountValue]=useState("0"),[billDiscountReason,setBillDiscountReason]=useState("");
 const [billAttemptKey,setBillAttemptKey]=useState(""),[paymentAttempt,setPaymentAttempt]=useState(null);
 const [menuOptions,setMenuOptions]=useState([]),[selectedMenu,setSelectedMenu]=useState(null),[chosenVariant,setChosenVariant]=useState(""),[chosenAddonIds,setChosenAddonIds]=useState([]);
 const owner=currentUser?.role==="owner",currency=settings?.currency_code||"INR";
 const loadTables=async()=>{const r=await api.restaurantTables();setTables(r.items||[]);};
 const loadOrder=async(id,direct=false)=>{const r=direct?await api.restaurantOrder(id):await api.restaurantTableOrder(id);setOrder(r.order||null);setItems(r.items||[]);setKots(r.kots||[]);if(!r.order){setPaymentAmount("");setPaymentAttempt(null);}};
 const reload=async()=>{if(isServiceOrder&&order?.id)await loadOrder(order.id,true);else if(table){await loadOrder(table.id);await loadTables();}};
 const unsentTotal=items.reduce((sum,item)=>sum+Math.max(0,Number(item.quantity)-Number(item.sent_quantity)),0);
 const invoiceBalance=order?.invoice_grand_total==null?0:Math.max(0,Number(order.invoice_grand_total)-Number(order.invoice_paid_total||0));
 useEffect(()=>{if(!apiMode)return;let cancelled=false;api.restaurantTables().then(r=>{if(!cancelled)setTables(r.items||[]);}).catch(e=>{if(!cancelled)setNotice(e.message||"Unable to load tables.");});return()=>{cancelled=true;};},[apiMode]);
 useEffect(()=>{if(!apiMode)return;let cancelled=false;api.restaurantMenuOptions().then(r=>{if(!cancelled)setMenuOptions(r.items||[]);}).catch(e=>{if(!cancelled)setNotice(e.message||"Unable to load restaurant menu options.");});return()=>{cancelled=true;};},[apiMode]);
 useEffect(()=>{if(!apiMode||!initialOrderId)return;let live=true;setIsServiceOrder(true);setTable(null);setBusy(true);api.restaurantOrder(initialOrderId).then(r=>{if(!live)return;setOrder(r.order||null);setItems(r.items||[]);setKots(r.kots||[]);const o=r.order;if(o)setTable({id:o.id,table_number:(o.order_type==="delivery"?"Delivery":"Takeaway")+" · Token #"+o.token_number,area:o.order_type});onOrderConsumed?.();}).catch(e=>{if(live)setNotice(e.message||"Unable to open order.");}).finally(()=>{if(live)setBusy(false);});return()=>{live=false;};},[apiMode,initialOrderId]);
 useEffect(()=>{if(order?.status==="billed"){setPaymentAmount(invoiceBalance.toFixed(2));setPaymentAttempt(null);}},[order?.id,order?.version,order?.status,invoiceBalance]);
 const choose=async t=>{setIsServiceOrder(false);setTable(t);setOrder(null);setItems([]);setKots([]);setTicket(null);setInvoicePreview(null);setPaymentAttempt(null);setNotice("");setBusy(true);try{await loadOrder(t.id);}catch(e){setNotice(e.message||"Unable to load table order.");}finally{setBusy(false);}};
 const saveTable=async e=>{e.preventDefault();setBusy(true);try{const body={table_number:form.table_number.trim(),capacity:Number(form.capacity),area:form.area.trim()||"Main",sort_order:Number(form.sort_order||0)};if(editId)await api.updateRestaurantTable(editId,body);else await api.createRestaurantTable(body);setShowForm(false);setEditId(null);setForm({table_number:"",capacity:2,area:"Main",sort_order:0});await loadTables();}catch(e){setNotice(e.message||"Unable to save table.");}finally{setBusy(false);}};
 const editTable=t=>{setEditId(t.id);setForm({table_number:t.table_number,capacity:t.capacity,area:t.area||"Main",sort_order:t.sort_order||0});setShowForm(true);};
 const submitTableOperation=async e=>{
  e.preventDefault();
  const target=tables.find(t=>t.id===operationTargetId);
  if(!target||!order||!table)return;
  setBusy(true);setNotice("");
  try{
   if(tableOperation==="move"){
    await api.moveRestaurantOrder(order.id,{target_table_id:target.id,order_version:Number(order.version),source_table_version:Number(table.version),target_table_version:Number(target.version),idempotency_key:uid()});
    setNotice("Order moved to "+target.table_number+". Earlier KOT tickets retain their original table history.");
   }else{
    const targetOrder=await api.restaurantOrder(target.active_order_id);
    await api.mergeRestaurantOrders(order.id,{target_order_id:targetOrder.order.id,source_order_version:Number(order.version),target_order_version:Number(targetOrder.order.version),source_table_version:Number(table.version),target_table_version:Number(target.version),idempotency_key:uid()});
    setNotice("Orders merged into "+target.table_number+". Previous KOT history remains on the source order.");
   }
   const floor=await api.restaurantTables();const refreshedTables=floor.items||[];setTables(refreshedTables);
   const refreshedTarget=refreshedTables.find(item=>item.id===target.id)||target;
   setTable(refreshedTarget);setIsServiceOrder(false);await loadOrder(refreshedTarget.id);
   setTableOperation("");setOperationTargetId("");
  }catch(error){setNotice(error.message||"Unable to complete table operation.");}
  finally{setBusy(false);}
 };
 const archiveTable=async t=>{if(!window.confirm("Archive "+t.table_number+"?"))return;setBusy(true);try{await api.archiveRestaurantTable(t.id);setTables(v=>v.filter(x=>x.id!==t.id));if(table?.id===t.id){setTable(null);setOrder(null);setItems([]);setKots([]);}}catch(e){setNotice(e.message||"Unable to archive table.");}finally{setBusy(false);}};
 const openOrder=async()=>{setBusy(true);try{await api.openRestaurantTable(table.id,{customer_id:customerId||null,idempotency_key:uid()});await reload();}catch(e){setNotice(e.message||"Unable to open table.");}finally{setBusy(false);}};
 const addProduct=async(p,selection={})=>{setBusy(true);try{await api.addRestaurantOrderItem(order.id,{product_id:p.id,quantity:1,variant_id:selection.variant_id||null,addon_ids:selection.addon_ids||[],idempotency_key:uid()});await reload();return true;}catch(e){setNotice(e.message||"Unable to add product.");return false;}finally{setBusy(false);}};
 const chooseProduct=p=>{
  const option=menuOptions.find(item=>item.product_id===p.id);
  if(!option||(!(option.variants||[]).length&&!(option.addon_groups||[]).length)){addProduct(p);return;}
  setSelectedMenu({product:p,option});setChosenVariant("");setChosenAddonIds([]);
 };
 const confirmMenuSelection=async()=>{
  if(!selectedMenu)return;
  const option=selectedMenu.option;
  if((option.variants||[]).length&&!chosenVariant){setNotice("Choose a product variant first.");return;}
  for(const group of option.addon_groups||[]){
   const count=chosenAddonIds.filter(id=>(group.addons||[]).some(addon=>addon.id===id)).length;
   if(count<Number(group.min_selections)||count>Number(group.max_selections)){setNotice("Select between "+group.min_selections+" and "+group.max_selections+" options for "+group.name+".");return;}
  }
  const added=await addProduct(selectedMenu.product,{variant_id:chosenVariant||null,addon_ids:chosenAddonIds});
  if(added)setSelectedMenu(null);
 };
 const editItem=async i=>{const raw=window.prompt("New total quantity (cannot be below sent quantity):",String(i.quantity));if(raw===null)return;const quantity=Number(raw);if(!Number.isFinite(quantity)||quantity<=0){setNotice("Enter a valid quantity.");return;}setBusy(true);try{await api.updateRestaurantOrderItem(order.id,i.id,{quantity});await reload();}catch(e){setNotice(e.message||"Unable to edit item.");}finally{setBusy(false);}};
 const removeItem=async i=>{if(!window.confirm("Remove "+i.product_name_snapshot+"?"))return;setBusy(true);try{await api.removeRestaurantOrderItem(order.id,i.id);await reload();}catch(e){setNotice(e.message||"Unable to remove item.");}finally{setBusy(false);}};
 const sendKot=async()=>{setBusy(true);try{const r=await api.sendRestaurantKot(order.id,{idempotency_key:uid()});await reload();setNotice("KOT "+(r.kot?.snapshot?.kot_number||"sent")+" sent.");}catch(e){setNotice(e.message||"Unable to send KOT.");}finally{setBusy(false);}};
 const cancelItem=async i=>{const reason=window.prompt("Reason for cancelling sent quantity:");if(!reason||!reason.trim()){setNotice("Cancellation reason is required.");return;}setBusy(true);try{await api.cancelRestaurantOrderItem(order.id,i.id,{reason:reason.trim(),idempotency_key:uid()});await reload();}catch(e){setNotice(e.message||"Unable to cancel item.");}finally{setBusy(false);}};
 const viewKot=async k=>{setBusy(true);try{const r=await api.printableRestaurantKot(k.id);setTicket(r.kot||null);}catch(e){setNotice(e.message||"Unable to load KOT.");}finally{setBusy(false);}};
 const billOrder=async()=>{if(!order||unsentTotal>0)return;setBusy(true);setNotice("");const key=billAttemptKey||uid();setBillAttemptKey(key);try{const result=await api.billRestaurantOrder(order.id,{version:Number(order.version),discount_type:billDiscountType,discount_value:Number(billDiscountValue||0),discount_reason:billDiscountReason.trim()||null,idempotency_key:key});const invoice=result.invoice||{};if(result.order?.status==="closed"){setTable(null);setOrder(null);setItems([]);setKots([]);await loadTables();setNotice("Invoice "+invoice.invoice_number+" is fully settled. "+(table?.table_number||"Table")+" is now available.");}else{setOrder({...result.order,invoice_grand_total:invoice.grand_total,invoice_paid_total:invoice.paid_total,invoice_number:invoice.invoice_number,invoice_status:invoice.status,invoice_tax_total:invoice.tax_total,invoice_discount_total:invoice.discount_total,invoice_subtotal:invoice.subtotal,invoice_tax_snapshot:invoice.tax_snapshot});}setBillAttemptKey("");setBillDiscountType("fixed");setBillDiscountValue("0");setBillDiscountReason("");setPaymentAmount(Number(invoice.grand_total||0).toFixed(2));setInvoicePreview({restaurantReceipt:true,id:invoice.id,invoice:invoice.invoice_number,invoice_number:invoice.invoice_number,created_at:invoice.created_at,customer_name:order.customer_name||"Walk-in customer",subtotal:Number(invoice.subtotal||0),discount_total:Number(invoice.discount_total||0),restaurant_discount_reason:invoice.restaurant_discount_reason||billDiscountReason.trim()||null,tax_total:Number(invoice.tax_total||0),grand_total:Number(invoice.grand_total||0),paid:Number(invoice.paid_total||0),payment_method:"cash",tax_snapshot:invoice.tax_snapshot||{},taxMode:invoice.tax_snapshot?.tax_mode||settings.tax_mode||"exclusive",items:(result.items||[]).map(item=>({id:item.id,product_id:item.product_id,name:item.description,description:item.description,quantity:Number(item.quantity),unit_price:Number(item.unit_price)}))});await loadTables();setNotice(result.order?.status==="closed" ? "Invoice "+invoice.invoice_number+" is fully settled. "+(table?.table_number||"Table")+" is now available." : "Invoice "+invoice.invoice_number+" created. Collect payment to release the table.");}catch(e){setNotice(e.message||"Unable to bill this table order.");}finally{setBusy(false);}};
 const recordPayment=async e=>{e.preventDefault();if(!order||order.status!=="billed")return;const amount=String(paymentAmount||"").trim(),method=paymentMethod;if(!/^\d{1,15}(?:\.\d{1,4})?$/.test(amount)||Number(amount)<=0){setNotice("Enter a valid payment amount.");return;}const signature=[order.id,amount,method,paymentReference.trim()].join("|"),key=paymentAttempt?.signature===signature?paymentAttempt.key:uid();setPaymentAttempt({signature,key});setBusy(true);setNotice("");try{const result=await api.payRestaurantOrder(order.id,{version:Number(order.version),amount,method,reference:paymentReference.trim()||null,idempotency_key:key});setPaymentAttempt(null);if(result.order?.status==="closed"){setNotice("Invoice fully paid. "+table.table_number+" is now available.");setOrder(null);setItems([]);setKots([]);setTable(null);await loadTables();}else{setOrder({...result.order,invoice_grand_total:result.invoice?.grand_total??order.invoice_grand_total,invoice_paid_total:result.invoice?.paid_total??order.invoice_paid_total,invoice_number:order.invoice_number,invoice_status:result.invoice?.status});setNotice("Payment recorded. Remaining balance: "+money(result.balance,currency));await loadTables();}setPaymentReference("");}catch(e){setNotice(e.message||"Unable to record payment.");}finally{setBusy(false);}};
 const viewInvoice=async()=>{if(!order?.invoice_id)return;setBusy(true);try{const response=await api.restaurantOrderInvoice(order.id),invoice=response.invoice||{};setInvoicePreview({restaurantReceipt:true,id:invoice.id,invoice:invoice.invoice_number,invoice_number:invoice.invoice_number,created_at:invoice.created_at,customer_name:invoice.customer_name||"Walk-in customer",subtotal:Number(invoice.subtotal||0),discount_total:Number(invoice.discount_total||0),tax_total:Number(invoice.tax_total||0),grand_total:Number(invoice.grand_total||0),paid:Number(invoice.paid_total||0),payment_method:response.payments?.[0]?.method||"cash",payment_breakdown:response.payment_breakdown||[],restaurant_discount_reason:invoice.restaurant_discount_reason||null,tax_snapshot:invoice.tax_snapshot||{},taxMode:invoice.tax_snapshot?.tax_mode||settings.tax_mode||"exclusive",items:(response.items||[]).map(item=>({id:item.id,product_id:item.product_id,name:item.description,description:item.description,quantity:Number(item.quantity),unit_price:Number(item.unit_price)}))});}catch(e){setNotice(e.message||"Unable to load invoice preview.");}finally{setBusy(false);}};
 const printKot=()=>{document.body.classList.add("restaurant-printing");document.body.classList.toggle("restaurant-print-80",paper==="80mm");window.addEventListener("afterprint",()=>document.body.classList.remove("restaurant-printing","restaurant-print-80"),{once:true});window.print();};
 if(!apiMode)return <div className="page"><div className="page-head"><div><p className="eyebrow">RESTAURANT</p><h2>Tables</h2></div></div><div className="alert">A live API connection is required for restaurant table operations.</div></div>;
 const snap=ticket?.snapshot||{};
 return <div className="page">
  <div className="page-head"><div><p className="eyebrow">RESTAURANT SERVICE</p><h2>{table?.table_number||"Tables"}</h2><p>{table?"Table order and kitchen tickets.":"Select a table to start or reopen its session."}</p></div><div className="head-actions">{table&&<button className="secondary" onClick={()=>{setTable(null);setIsServiceOrder(false);setOrder(null);setItems([]);setKots([]);setTicket(null);setInvoicePreview(null);if(isServiceOrder)onOrderClosed?.();}}>← {isServiceOrder?"Orders":"Floor"}</button>}{owner&&!table&&!isServiceOrder&&<button className="primary" onClick={()=>{setEditId(null);setForm({table_number:"",capacity:2,area:"Main",sort_order:tables.length+1});setShowForm(true);}}>+ Add table</button>}</div></div>
  {notice&&<div className="alert" role="status">{notice}</div>}
  {showForm&&owner&&<form className="card form-card" onSubmit={saveTable}><h3>{editId?"Edit table":"Create table"}</h3><div className="form-grid"><Field label="Table number"><input required maxLength="40" value={form.table_number} onChange={e=>setForm({...form,table_number:e.target.value})}/></Field><Field label="Capacity"><input type="number" min="1" max="100" value={form.capacity} onChange={e=>setForm({...form,capacity:e.target.value})}/></Field><Field label="Area"><input value={form.area} onChange={e=>setForm({...form,area:e.target.value})}/></Field><Field label="Floor order"><input type="number" value={form.sort_order} onChange={e=>setForm({...form,sort_order:e.target.value})}/></Field></div><div className="modal-form-actions"><button type="button" className="secondary" onClick={()=>setShowForm(false)}>Cancel</button><button className="primary" disabled={busy}>Save table</button></div></form>}
  {!table&&!isServiceOrder?<section className="card"><div className="restaurant-toolbar"><div><h3>Floor plan</h3><small>{tables.length} active table(s) · Amber means an active order</small></div><button type="button" className="secondary" onClick={()=>loadTables().catch(e=>setNotice(e.message))}>Refresh</button></div>{tables.length?<div className="restaurant-floor">{tables.map(t=><div className="restaurant-table-card" key={t.id}><button className="restaurant-table-select" type="button" onClick={()=>choose(t)}><strong>{t.table_number}</strong><small>{t.area||"Main"} · {t.capacity} seats</small><span className={"restaurant-status"+(t.active_order_id?" busy":"")}>{t.active_order_id?t.active_order_status:"Available"}</span>{t.ready_kot&&<span className="restaurant-ready-badge">Ready to serve</span>}{t.active_order_status==="billed"&&<small>Balance: {money(t.active_invoice_balance||0,currency)}</small>}</button>{owner&&<div className="restaurant-table-actions"><button type="button" onClick={()=>editTable(t)}>Edit</button><button type="button" disabled={busy} onClick={()=>archiveTable(t)}>Archive</button></div>}</div>)}</div>:<Empty title="No active tables" text="Use Add table to create your floor."/>}</section>:<div className="restaurant-order-layout">
   <div className="restaurant-order-main"><section className="card"><div className="restaurant-toolbar"><div><h3>{table.table_number} · {order?"Current order":"No active order"}</h3><small>{table.area||"Main"} · {order?.customer_name||"Walk-in customer"} · {order?.status||"Not opened"}</small></div>{order?.status==="open"&&!isServiceOrder&&<div className="restaurant-open-actions"><button type="button" className="secondary" disabled={busy} onClick={()=>{setTableOperation("move");setOperationTargetId("");}}>Move table</button><button type="button" className="secondary" disabled={busy} onClick={()=>{setTableOperation("merge");setOperationTargetId("");}}>Merge order</button></div>}{!order&&!isServiceOrder&&<div className="restaurant-open-actions"><select aria-label="Optional customer" value={customerId} onChange={e=>setCustomerId(e.target.value)}><option value="">Walk-in customer</option>{customers.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select><button type="button" className="primary" disabled={busy} onClick={openOrder}>Open table</button></div>}</div>
    {!order?<Empty title="Table is available" text="Open this table to start a walk-in or customer order."/>:<><div className="restaurant-item-list">{items.map(i=>{const unsent=Math.max(0,Number(i.quantity)-Number(i.sent_quantity)),cancellable=Math.max(0,Number(i.sent_quantity)-Number(i.cancelled_quantity));return <div className="restaurant-item" key={i.id}><div><strong>{i.product_name_snapshot}{i.variant_snapshot?.name?" · "+i.variant_snapshot.name:""}</strong><small>{money(i.unit_price_snapshot,currency)} each · qty {i.quantity} · sent {i.sent_quantity} · unsent {unsent} · cancelled {i.cancelled_quantity}</small>{i.addons_snapshot?.length>0&&<small>Add-ons: {i.addons_snapshot.map(addon=>addon.name).join(", ")}</small>}{i.note&&<small>{i.note}</small>}</div><div className="restaurant-item-actions">{order.status==="open"&&unsent>0&&<button type="button" disabled={busy} onClick={()=>editItem(i)}>Edit qty</button>}{order.status==="open"&&Number(i.sent_quantity)===0&&Number(i.cancelled_quantity)===0&&<button type="button" disabled={busy} onClick={()=>removeItem(i)}>Remove</button>}{order.status==="open"&&cancellable>0&&<button type="button" disabled={busy} onClick={()=>cancelItem(i)}>Cancel sent</button>}</div></div>;})}{!items.length&&<Empty title="No items yet" text="Choose a product from the menu."/>}</div>{order.status==="open"?<><div className="restaurant-bill-options"><div className="form-grid"><Field label="Discount type"><select value={billDiscountType} onChange={e=>setBillDiscountType(e.target.value)}><option value="fixed">Fixed amount</option><option value="percent">Percentage</option></select></Field><Field label={billDiscountType==="percent"?"Discount (%)":"Discount amount"}><input type="number" min="0" max={billDiscountType==="percent"?100:999999999999999} step="0.01" value={billDiscountValue} onChange={e=>setBillDiscountValue(e.target.value)}/></Field><Field label="Reason (optional)"><input maxLength="500" value={billDiscountReason} onChange={e=>setBillDiscountReason(e.target.value)} placeholder="Discount reason"/></Field></div></div><div className="restaurant-toolbar"><strong>{money(items.reduce((sum,i)=>sum+Number(i.unit_price_snapshot)*Number(i.quantity),0),currency)}</strong><div className="restaurant-billing-actions"><button type="button" className="secondary" disabled={busy||unsentTotal>0||!items.length} onClick={billOrder}>Bill</button><button type="button" className="primary" disabled={busy||unsentTotal===0} onClick={sendKot}>Send KOT</button></div></div>{unsentTotal>0&&<small>Send all unsent quantities to the kitchen before billing.</small>}</>:<><div className="restaurant-toolbar"><div><strong>Invoice {order.invoice_number||order.invoice_id}</strong><small>Total {money(order.invoice_grand_total||0,currency)} · Paid {money(order.invoice_paid_total||0,currency)} · Balance {money(invoiceBalance,currency)}</small></div><button type="button" className="secondary" disabled={busy} onClick={viewInvoice}>View invoice</button></div><form className="restaurant-payment-form" onSubmit={recordPayment}><div className="section-title"><div><h3>Record payment</h3><small>Partial payments keep the table occupied. Full settlement releases it.</small></div></div><div className="form-grid"><Field label="Payment amount"><input required type="number" min="0.0001" step="0.0001" max={invoiceBalance} value={paymentAmount} onChange={e=>setPaymentAmount(e.target.value)}/></Field><Field label="Payment method"><select value={paymentMethod} onChange={e=>setPaymentMethod(e.target.value)}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="other">Other</option></select></Field><Field label="Reference (optional)"><input maxLength="200" value={paymentReference} onChange={e=>setPaymentReference(e.target.value)} placeholder="Transaction reference"/></Field></div><div className="restaurant-payment-actions"><button type="button" className="secondary" onClick={()=>setPaymentAmount(invoiceBalance.toFixed(2))}>Use full balance</button><button type="submit" className="primary" disabled={busy||invoiceBalance<=0}>{busy?"Recording…":"Record payment"}</button></div></form></>}</>}
   </section><section className="card"><div className="section-title"><div><h3>Kitchen tickets</h3><small>Sequential per table session.</small></div></div>{kots.length?kots.map(k=><div className="list-row" key={k.id}><div><strong>{k.snapshot?.kot_number||String(k.kot_number).padStart(3,"0")} · {k.kot_type==="cancellation"?"Cancellation":"Items"}</strong><small>{new Date(k.created_at).toLocaleString()}</small></div><button type="button" className="secondary" onClick={()=>viewKot(k)}>View / Print</button></div>):<Empty title="No KOTs sent" text="Send unsent quantities to create a ticket."/>}</section></div>
   <aside className="card"><div className="section-title"><div><h3>Menu</h3><small>Existing products · price captured when added</small></div></div>{products.length?<div className="restaurant-menu">{products.filter(p=>p.is_active!==false).map(p=><button type="button" key={p.id} disabled={!order||order.status!=="open"||busy} onClick={()=>chooseProduct(p)}><strong>{p.name}</strong><small>{(menuOptions.find(item=>item.product_id===p.id)?.variants?.length||menuOptions.find(item=>item.product_id===p.id)?.addon_groups?.length)?"Choose options":"Add · "+money(p.selling_price,currency)}</small></button>)}</div>:<Empty title="No products" text="Add products in the Products module first."/>}{owner&&<p className="muted-copy">Staff access requires the organization-level tables permission.</p>}</aside>
  </div>}
  {tableOperation&&<Modal title={tableOperation==="move"?"Move order to a free table":"Merge another table order"} onClose={()=>{setTableOperation("");setOperationTargetId("");}}>
   <form className="modal-form" onSubmit={submitTableOperation}>
    <Field label={tableOperation==="move"?"Available destination table":"Merge into occupied table"}>
     <select required value={operationTargetId} onChange={e=>setOperationTargetId(e.target.value)}>
      <option value="">Choose a table</option>
      {tables.filter(t=>t.id!==table?.id&&(tableOperation==="move"?!t.active_order_id:Boolean(t.active_order_id&&t.active_order_status==="open"))).map(t=><option key={t.id} value={t.id}>{t.table_number} · {t.area||"Main"}{t.active_order_id?" · Open order":" · Available"}</option>)}
     </select>
    </Field>
    <p className="muted-copy">{tableOperation==="move"?"Only an available table in the same store can receive this open order.":"Items move to the selected table order. Existing KOT tickets remain in the source order history."}</p>
    <div className="modal-actions"><button type="button" className="secondary" onClick={()=>{setTableOperation("");setOperationTargetId("");}}>Cancel</button><button type="submit" className="primary" disabled={busy||!operationTargetId}>{busy?"Working…":tableOperation==="move"?"Move order":"Merge orders"}</button></div>
   </form>
  </Modal>}
  {selectedMenu&&<Modal title={"Choose options · "+selectedMenu.product.name} onClose={()=>setSelectedMenu(null)}>
   <div className="menu-selection-body">
    {(selectedMenu.option.variants||[]).length>0&&<section><h3>Choose variant</h3><Field label="Variant"><select value={chosenVariant} onChange={event=>setChosenVariant(event.target.value)}><option value="">Select a variant</option>{selectedMenu.option.variants.map(variant=><option key={variant.id} value={variant.id}>{variant.name} · {money(variant.price,currency)}</option>)}</select></Field></section>}
    {(selectedMenu.option.addon_groups||[]).map(group=>{
     const selectedCount=chosenAddonIds.filter(id=>group.addons.some(addon=>addon.id===id)).length;
     return <section key={group.id}><h3>{group.name}</h3><small>Choose {group.min_selections}–{group.max_selections}</small>{group.addons.map(addon=>{
      const checked=chosenAddonIds.includes(addon.id);
      return <label className="check-row" key={addon.id}><input type="checkbox" checked={checked} disabled={!checked&&selectedCount>=Number(group.max_selections)} onChange={event=>setChosenAddonIds(current=>event.target.checked?[...current,addon.id]:current.filter(id=>id!==addon.id))}/><span>{addon.name} · {money(addon.price,currency)}</span></label>;
     })}</section>;
    })}
    <div className="modal-actions"><button type="button" className="secondary" onClick={()=>setSelectedMenu(null)}>Cancel</button><button type="button" className="primary" disabled={busy} onClick={confirmMenuSelection}>Add to order</button></div>
   </div>
  </Modal>}
  {ticket&&<section className="restaurant-kot-section"><div className="restaurant-kot-actions"><button type="button" className="secondary" onClick={()=>setTicket(null)}>Close KOT</button><label>Paper width <select value={paper} onChange={e=>setPaper(e.target.value)}><option value="58mm">58mm</option><option value="80mm">80mm</option></select></label><button type="button" className="primary" onClick={printKot}>Print KOT</button></div><article className="restaurant-kot-paper"><div className="restaurant-kot-head"><h2>{snap.kot_type==="cancellation"?"CANCELLATION KOT":"KITCHEN ORDER"}</h2><p>Puravigal POS</p><p><strong>{snap.table_number||ticket.table_number}</strong> · KOT {snap.kot_number||String(ticket.kot_number).padStart(3,"0")}</p><p>{new Date(ticket.created_at).toLocaleString()}</p></div>{snap.cancellation_reason&&<p className="restaurant-kot-cancel">Reason: {snap.cancellation_reason}</p>}{(snap.items||[]).map((item,index)=><div className="restaurant-kot-line" key={item.order_item_id||index}><strong>{item.name}</strong><b>× {item.quantity}</b>{item.variant?.name&&<small>Variant: {item.variant.name}</small>}{item.addons?.length>0&&<small>Add-ons: {item.addons.map(addon=>addon.name).join(", ")}</small>}{item.note&&<small>{item.note}</small>}</div>)}<p>--- Kitchen copy ---</p></article></section>}
  {invoicePreview&&<InvoicePreview sale={invoicePreview} settings={settings} onClose={()=>setInvoicePreview(null)}/>}
 </div>;
}
function RestaurantMenuOptions({products,apiMode,currentUser}) {
 const [items,setItems]=useState([]),[selectedProductId,setSelectedProductId]=useState(""),[draft,setDraft]=useState(null);
 const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[notice,setNotice]=useState("");
 const makeDraft=item=>item?{version:item.version,variants:(item.variants||[]).map(v=>({...v})),addon_groups:(item.addon_groups||[]).map(g=>({...g,addons:(g.addons||[]).map(a=>({...a}))}))}:{version:0,variants:[],addon_groups:[]};
 const refresh=async keepId=>{const response=await api.restaurantMenuOptions();const next=response.items||[];setItems(next);const id=keepId||selectedProductId||next[0]?.product_id||"";setSelectedProductId(id);setDraft(makeDraft(next.find(x=>x.product_id===id)));};
 useEffect(()=>{let cancelled=false;if(!apiMode){setLoading(false);return;}api.restaurantMenuOptions().then(response=>{if(cancelled)return;const next=response.items||[];setItems(next);setSelectedProductId(next[0]?.product_id||"");setDraft(makeDraft(next[0]));}).catch(error=>{if(!cancelled)setNotice(error.message||"Unable to load menu options.");}).finally(()=>{if(!cancelled)setLoading(false);});return()=>{cancelled=true;};},[apiMode]);
 const selectProduct=id=>{setSelectedProductId(id);setDraft(makeDraft(items.find(x=>x.product_id===id)));};
 const updateVariant=(i,key,value)=>setDraft(d=>({...d,variants:d.variants.map((x,j)=>j===i?{...x,[key]:value}:x)}));
 const updateGroup=(i,key,value)=>setDraft(d=>({...d,addon_groups:d.addon_groups.map((x,j)=>j===i?{...x,[key]:value}:x)}));
 const updateAddon=(gi,ai,key,value)=>setDraft(d=>({...d,addon_groups:d.addon_groups.map((g,i)=>i===gi?{...g,addons:g.addons.map((a,j)=>j===ai?{...a,[key]:value}:a)}:g)}));
 const addVariant=()=>setDraft(d=>({...d,variants:[...d.variants,{name:"",price:"0.00",sort_order:d.variants.length}]}));
 const addGroup=()=>setDraft(d=>({...d,addon_groups:[...d.addon_groups,{name:"",min_selections:0,max_selections:0,sort_order:d.addon_groups.length,addons:[]}]}));
 const addAddon=gi=>setDraft(d=>({...d,addon_groups:d.addon_groups.map((g,i)=>i===gi?{...g,addons:[...g.addons,{name:"",price:"0.00",sort_order:g.addons.length}],max_selections:Math.max(Number(g.max_selections||0),1)}:g)}));
 const removeAddon=(gi,ai)=>setDraft(d=>({...d,addon_groups:d.addon_groups.map((g,i)=>{if(i!==gi)return g;const addons=g.addons.filter((a,j)=>j!==ai),max=Math.min(Number(g.max_selections||0),addons.length);return {...g,addons,max_selections:max,min_selections:Math.min(Number(g.min_selections||0),max)};})}));
 const save=async()=>{if(!selectedProductId||!draft)return;setBusy(true);setNotice("");try{await api.saveRestaurantMenuOptions(selectedProductId,{version:Number(draft.version||0),variants:draft.variants.map((v,i)=>({...v,name:String(v.name||"").trim(),price:Number(v.price),sort_order:Number(v.sort_order??i)})),addon_groups:draft.addon_groups.map((g,i)=>({...g,name:String(g.name||"").trim(),min_selections:Number(g.min_selections||0),max_selections:Number(g.max_selections||0),sort_order:Number(g.sort_order??i),addons:g.addons.map((a,j)=>({...a,name:String(a.name||"").trim(),price:Number(a.price),sort_order:Number(a.sort_order??j)}))})),idempotency_key:uid()});await refresh(selectedProductId);setNotice("Menu options saved. Existing order snapshots are unchanged.");notifyUser("Restaurant menu options saved.");}catch(error){setNotice(error.message||"Unable to save menu options.");}finally{setBusy(false);}};
 const product=products.find(x=>x.id===selectedProductId);
 if(!apiMode)return <div className="page"><div className="page-head"><h2>Menu options</h2></div><div className="alert">A live API connection is required.</div></div>;
 if(currentUser?.role!=="owner")return <div className="page"><Empty title="Owner access required" text="Only the organization owner can manage variants and add-ons."/></div>;
 return <div className="page"><div className="page-head"><div><p className="eyebrow">RESTAURANT SETUP</p><h2>Menu options</h2><p>Define variants, their prices, and optional add-on groups.</p></div></div>{notice&&<div className="alert" role="status">{notice}</div>}{loading?<section className="card"><Empty title="Loading menu"/></section>:<section className="card form-card"><div className="form-grid"><Field label="Product"><select value={selectedProductId} onChange={e=>selectProduct(e.target.value)}><option value="">Choose a product</option>{products.filter(p=>p.is_active!==false).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><div><span className="field-label">Current version</span><strong>{draft?.version??0}</strong><small className="muted-copy">Version checking prevents overwriting a newer edit.</small></div></div>{product&&draft&&<><div className="section-title"><div><h3>{product.name}</h3><small>Base price {money(product.selling_price)}</small></div></div><div className="section-title"><h3>Variants</h3><button type="button" className="secondary" onClick={addVariant}>+ Add variant</button></div>{draft.variants.map((v,i)=><div className="form-grid" key={v.id||"variant-"+i}><Field label="Variant name"><input value={v.name||""} maxLength="80" onChange={e=>updateVariant(i,"name",e.target.value)}/></Field><Field label="Price"><input type="number" min="0" step="0.0001" value={v.price??0} onChange={e=>updateVariant(i,"price",e.target.value)}/></Field><button type="button" className="secondary" onClick={()=>setDraft(d=>({...d,variants:d.variants.filter((x,j)=>j!==i)}))}>Remove</button></div>)}{!draft.variants.length&&<Empty title="No variants" text="Products without variants use the standard selling price."/>}<div className="section-title"><h3>Add-on groups</h3><button type="button" className="secondary" onClick={addGroup}>+ Add group</button></div>{draft.addon_groups.map((g,i)=><div className="card" key={g.id||"group-"+i}><div className="form-grid"><Field label="Group name"><input value={g.name||""} maxLength="80" onChange={e=>updateGroup(i,"name",e.target.value)}/></Field><Field label="Minimum selections"><input type="number" min="0" max={g.addons.length} value={g.min_selections??0} onChange={e=>updateGroup(i,"min_selections",e.target.value)}/></Field><Field label="Maximum selections"><input type="number" min="0" max={g.addons.length} value={g.max_selections??0} onChange={e=>updateGroup(i,"max_selections",e.target.value)}/></Field><button type="button" className="secondary" onClick={()=>setDraft(d=>({...d,addon_groups:d.addon_groups.filter((x,j)=>j!==i)}))}>Remove group</button></div>{g.addons.map((a,j)=><div className="form-grid" key={a.id||"addon-"+j}><Field label="Add-on"><input value={a.name||""} maxLength="80" onChange={e=>updateAddon(i,j,"name",e.target.value)}/></Field><Field label="Extra price"><input type="number" min="0" step="0.0001" value={a.price??0} onChange={e=>updateAddon(i,j,"price",e.target.value)}/></Field><button type="button" className="secondary" onClick={()=>removeAddon(i,j)}>Remove add-on</button></div>)}<button type="button" className="secondary" onClick={()=>addAddon(i)}>+ Add option</button></div>)}<div className="modal-form-actions"><button className="primary" type="button" disabled={busy} onClick={save}>{busy?"Saving…":"Save menu options"}</button></div></>}</section>}</div>;
}

function loadRazorpayCheckout(){
 return new Promise((resolve,reject)=>{
  if(window.Razorpay){resolve(true);return;}
  const existing=document.querySelector('script[data-razorpay-checkout="true"]');
  if(existing){existing.addEventListener("load",()=>resolve(Boolean(window.Razorpay)),{once:true});existing.addEventListener("error",()=>reject(new Error("Unable to load Razorpay Checkout.")),{once:true});return;}
  const script=document.createElement("script");
  script.src="https://checkout.razorpay.com/v1/checkout.js";
  script.async=true;
  script.dataset.razorpayCheckout="true";
  script.onload=()=>window.Razorpay?resolve(true):reject(new Error("Razorpay Checkout did not initialize."));
  script.onerror=()=>{script.remove();reject(new Error("Unable to load Razorpay Checkout. Check your internet connection and try again."));};
  document.body.appendChild(script);
 });
}

function RazorpayUpgrade({user,onClose}){
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(""),[success,setSuccess]=useState(false);
 const startTestPayment=async()=>{
  setBusy(true);setNotice("");setSuccess(false);
  try{
   const order=await api.createRazorpayOrder();
   await loadRazorpayCheckout();
   const checkout=new window.Razorpay({
    key:order.key_id,
    amount:order.amount,
    currency:order.currency,
    name:"Puravigal POS",
    description:"₹1 Razorpay Test Mode checkout",
    order_id:order.order_id,
    prefill:{name:user?.display_name||"",email:user?.email||""},
    notes:{purpose:"upgrade_test"},
    theme:{color:"#315be8"},
    modal:{ondismiss:()=>{setBusy(false);setNotice("Checkout was closed. No subscription changes were made.");}},
    handler:async function(response){
     try{
      const result=await api.verifyRazorpayPayment(response);
      if(result.verified){setSuccess(true);setNotice("Test payment verified successfully. This was a simulated Test Mode payment; no subscription has been activated.");}
      else{setNotice("Payment could not be verified. No subscription changes were made.");}
     }catch(error){setNotice(error.message||"Payment verification failed. No subscription changes were made.");}
     finally{setBusy(false);}
    }
   });
   checkout.on("payment.failed",function(event){setBusy(false);const detail=event&&event.error||{};const parts=[detail.description,detail.reason&&("Reason: "+detail.reason),detail.code&&("Code: "+detail.code)].filter(Boolean);setNotice("Razorpay test payment failed. "+(parts.join(" · ")||"No payment was confirmed.")+" No subscription changes were made.");});
   checkout.open();
  }catch(error){setBusy(false);setNotice(error.message||"Unable to start Razorpay Test Mode checkout.");}
 };
 return <Modal title="Upgrade Puravigal POS" onClose={busy?()=>{}:onClose}>
  <div className="upgrade-checkout">
   <div className="upgrade-plan-row"><div><span className="eyebrow">PAYMENT GATEWAY CHECK</span><h3>Razorpay Test Checkout</h3><p>This temporary ₹1 test checks the checkout and signature-verification flow only.</p></div><strong>₹1.00</strong></div>
   <div className="upgrade-detail-list"><div><span>Mode</span><strong className="test-mode-label">TEST MODE</strong></div><div><span>Charge</span><strong>Simulated · No real money</strong></div><div><span>Plan activation</span><strong>Disabled during testing</strong></div></div>
   {notice&&<div className={"alert "+(success?"success":"")}>{notice}</div>}
   {success&&<div className="upgrade-success"><NavIcon name="reports"/>Payment signature verified successfully.</div>}
   <div className="modal-form-actions"><button className="secondary" disabled={busy} onClick={onClose}>Close</button><button className="primary" disabled={busy||success} onClick={startTestPayment}>{busy?"Opening checkout…":success?"Test complete":"Pay ₹1 test amount"}</button></div>
   <small className="upgrade-footnote">Live payments are disabled. A successful test does not charge your bank account or enable paid features.</small>
  </div>
 </Modal>;
}


export default function App(){
 const [authReady,setAuthReady]=useState(!isApiConfigured||Boolean(getAccessToken())),[user,setUser]=useState(null),[active,setActive]=useState("dashboard"),[data,setData]=useState(load()),[apiMode,setApiMode]=useState(isApiConfigured),[loading,setLoading]=useState(isApiConfigured),[settings,setSettings]=useState(data.settings),[accountOpen,setAccountOpen]=useState(false),[addUserOpen,setAddUserOpen]=useState(false),[teamRefresh,setTeamRefresh]=useState(0),[upgradeOpen,setUpgradeOpen]=useState(false),[ssoError,setSsoError]=useState(""); const addUserIntent=useRef(false); const logoutMarkerAtMount=useRef(centralLogoutMarker()); const forcedCentralLogout=useRef(false);
 const [globalToast,setGlobalToast]=useState(null);
 const [pendingRestaurantOrderId,setPendingRestaurantOrderId]=useState("");
 useEffect(()=>{const onNotification=e=>{const detail=e.detail||{};setGlobalToast({message:detail.message||"Action completed.",type:detail.type||"success",id:Date.now()});};window.addEventListener("pos:notification",onNotification);return()=>window.removeEventListener("pos:notification",onNotification);},[]);
 useEffect(()=>{if(!globalToast)return;const id=window.setTimeout(()=>setGlobalToast(null),4200);return()=>window.clearTimeout(id);},[globalToast?.id]);
 useEffect(()=>{addUserIntent.current=false;setAddUserOpen(false);setAccountOpen(false);},[]);
 useEffect(()=>save(data),[data]);
 useEffect(()=>{if(!isApiConfigured||!user)return; (async()=>{try{const p=await api.products(),c=await api.customers(),inv=await api.invoices();if(user.role==="owner"){const [sup,pur,st]=await Promise.all([api.suppliers(),api.purchaseList(),api.settings()]);setData(d=>({...d,products:p.items,customers:c.items,suppliers:sup.items,sales:inv.items,purchases:pur.items,settings:{...d.settings,...st.organization,...st.business}}));setSettings(x=>({...x,...st.organization,...st.business}));}else{const bp=await api.businessProfile();setData(d=>({...d,products:p.items,customers:c.items,sales:inv.items,settings:{...d.settings,...bp,currency_code:user.currency_code||bp.currency_code||d.settings.currency_code}}));setSettings(x=>({...x,...bp,currency_code:user.currency_code||bp.currency_code||x.currency_code}));}}catch(e){console.warn(e.message)}})();},[user]);
 useEffect(()=>{
  if(!isApiConfigured){setLoading(false);return;}
  let cancelled=false;
  const accountToken=new URLSearchParams(window.location.hash.slice(1)).get("account_access_token");
  if(accountToken){
   (async()=>{
    try{
     const r=await api.exchangeAccountToken(accountToken);
     if(cancelled)return;
     window.history.replaceState({},document.title,window.location.pathname+window.location.search);
     setSsoError("");
     saveSession(r.session);
     const nextUser={...r.user,role:r.role||r.user?.role||"owner",permissions:r.permissions||r.user?.permissions||["billing","customers","inventory"],organization_id:r.organization_id,...(r.organization||{})};
     setApiMode(true);setUser(nextUser);setAddUserOpen(false);setAccountOpen(false);
     setActive(nextUser.role==="owner"?"dashboard":((nextUser.permissions||["billing","customers","inventory"])[0]||"billing"));
     setAuthReady(true);
    }catch(e){
     clearSession();
     if(!cancelled)setSsoError(e.message||"Unable to connect to Puravigal Accounts. Please check the account API configuration and try again.");
    }finally{if(!cancelled)setLoading(false);}
   })();
   return ()=>{cancelled=true;};
  }
  if(!getAccessToken()){
   const redirect=encodeURIComponent(window.location.origin+"/sso/callback");
   window.location.replace("https://accounts.puravigal.com/?redirect_to="+redirect);
   return ()=>{cancelled=true;};
  }
  (async()=>{
   try{
    const me=await api.me();if(cancelled)return;
    setUser(me);setAddUserOpen(false);setAccountOpen(false);
    setActive(me.role==="owner"?"dashboard":((me.permissions||["billing","customers","inventory"])[0]||"billing"));
    setAuthReady(true);
   }catch(e){
    clearSession();
    if(!cancelled){
     const redirect=encodeURIComponent(window.location.origin+"/sso/callback");
     window.location.replace("https://accounts.puravigal.com/?redirect_to="+redirect);
    }
   }finally{if(!cancelled)setLoading(false);}
  })();
  return ()=>{cancelled=true;};
 },[]);
 // Keep an already-open POS tab synchronized with central sign-out/session revocation.
 useEffect(()=>{
  if(!isApiConfigured||!user)return;
  let checking=false;
  let signedOut=false;
  const checkSession=async()=>{
   if(checking||signedOut||document.visibilityState==="hidden")return;
   checking=true;
   try{
    await api.me();
   }catch(_){
    signedOut=true;
    clearSession();
    setUser(null);
    setAuthReady(false);
    window.location.replace("https://accounts.puravigal.com/?logout=true");
   }finally{
    checking=false;
   }
  };
  const onVisible=()=>{if(document.visibilityState==="visible")checkSession();};
  window.addEventListener("focus",checkSession);
  document.addEventListener("visibilitychange",onVisible);
  const timer=window.setInterval(checkSession,15000);
  return ()=>{
   window.removeEventListener("focus",checkSession);
   document.removeEventListener("visibilitychange",onVisible);
   window.clearInterval(timer);
  };
 },[user]);
 // A shared parent-domain cookie lets Accounts sign-out reach an already-open POS tab.
 useEffect(()=>{
  if(!isApiConfigured||!user)return;
  const checkCentralLogout=async()=>{
   if(forcedCentralLogout.current)return;
   const marker=centralLogoutMarker();
   if(!marker||marker===logoutMarkerAtMount.current)return;
   forcedCentralLogout.current=true;
   try{
    const refreshToken=localStorage.getItem("puravi_refresh");
    if(refreshToken)await api.logout({refresh_token:refreshToken});
   }catch(_){}
   clearSession();
   setUser(null);
   setAuthReady(false);
   window.location.replace("https://accounts.puravigal.com/?logout=true");
  };
  const timer=window.setInterval(checkCentralLogout,1000);
  window.addEventListener("focus",checkCentralLogout);
  document.addEventListener("visibilitychange",checkCentralLogout);
  checkCentralLogout();
  return ()=>{
   window.clearInterval(timer);
   window.removeEventListener("focus",checkCentralLogout);
   document.removeEventListener("visibilitychange",checkCentralLogout);
  };
 },[user]);
 if(loading)return <div className="loading-screen"><div className="spinner"/><strong>Connecting your Puravigal account…</strong><small>Preparing your secure POS workspace</small></div>;
 if(!authReady&&ssoError)return <div className="loading-screen"><strong>Could not connect your Puravigal account</strong><small>{ssoError}</small><button className="primary" onClick={()=>window.location.reload()}>Try again</button><button className="secondary" onClick={()=>window.location.replace("https://accounts.puravigal.com/")}>Back to Puravigal Accounts</button></div>;
 if(!authReady)return <div className="loading-screen"><div className="spinner"/><strong>Redirecting to Puravigal Accounts…</strong><small>Sign in with your common Puravigal account</small></div>;
 const currentUser=user||data.user||seed.user;
 const logout=async()=>{addUserIntent.current=false;setAddUserOpen(false);setAccountOpen(false);try{if(apiMode)await api.logout({refresh_token:localStorage.getItem("puravi_refresh")});}catch{}clearSession();setUser(null);window.location.replace("https://accounts.puravigal.com/?logout=true");};
 const isSuperAdmin=currentUser.role==="owner";
 const normalPermissions=Array.isArray(currentUser.permissions)?currentUser.permissions:["billing","customers","inventory"];
 const businessMode=normalizeBusinessMode(currentUser.business_mode);
 const visibleModules=getVisibleModules({businessMode,modules,role:currentUser.role,permissions:normalPermissions});
 const visibleModuleIds=new Set(visibleModules.map(module=>module.id));
 const safeActive=visibleModuleIds.has(active)?active:(visibleModules[0]?.id||"billing");
 const go=id=>{setActive(visibleModuleIds.has(id)?id:safeActive);setAccountOpen(false);};
 const refreshBusinessModeContext=async()=>{
  const refreshedUser=await api.me();
  setUser(refreshedUser);
  let refreshedSettings={business_mode:refreshedUser.business_mode};
  try{
   const settingsResponse=await api.settings();
   refreshedSettings={...settingsResponse.organization,...settingsResponse.business};
  }catch(_){/* /api/me remains the authoritative refreshed organization context. */}
  setSettings(current=>({...current,...refreshedSettings}));
  setData(current=>({...current,settings:{...current.settings,...refreshedSettings}}));
  return refreshedUser;
 };
 const content=safeActive==="dashboard"?<Dashboard data={data} settings={settings} onGo={go} apiMode={apiMode} currentUser={currentUser}/>:safeActive==="kitchen"?<KitchenDisplay apiMode={apiMode}/>:safeActive==="token-display"?<TokenDisplay apiMode={apiMode}/>:safeActive==="reservations"?<RestaurantReservations apiMode={apiMode}/>:safeActive==="restaurant-inventory"?<RestaurantInventoryRecipes apiMode={apiMode} products={data.products} settings={settings}/>:safeActive==="orders"?<RestaurantOrders apiMode={apiMode} onOpenOrder={id=>{setPendingRestaurantOrderId(id);go("tables");}}/>:safeActive==="tables"?<Tables products={data.products} customers={data.customers} settings={settings} apiMode={apiMode} currentUser={currentUser} initialOrderId={pendingRestaurantOrderId} onOrderConsumed={()=>setPendingRestaurantOrderId("")} onOrderClosed={()=>go("orders")}/>:safeActive==="menu"?<RestaurantMenuOptions products={data.products} apiMode={apiMode} currentUser={currentUser}/>:safeActive==="billing"?<Billing data={data} setData={setData} settings={settings} apiMode={apiMode}/>:safeActive==="products"?<Products data={data} setData={setData} settings={settings} apiMode={apiMode}/>:safeActive==="inventory"?<Inventory data={data} setData={setData} settings={settings} apiMode={apiMode}/>:safeActive==="purchases"?<Purchases data={data} setData={setData} settings={settings} apiMode={apiMode}/>:safeActive==="customers"?<People kind="Customers" data={data} setData={setData} apiMode={apiMode}/>:safeActive==="suppliers"?<People kind="Suppliers" data={data} setData={setData} apiMode={apiMode}/>:safeActive==="reports"?<Reports data={data} settings={settings} apiMode={apiMode}/>:safeActive==="restaurant-reports"?<RestaurantReports settings={settings} apiMode={apiMode}/>:safeActive==="returns"?<Returns data={data} setData={setData} settings={settings} apiMode={apiMode}/>:<Settings data={data} setData={setData} settings={settings} setSettings={setSettings} apiMode={apiMode} onLogout={logout} currentUser={currentUser} teamRefresh={teamRefresh} onBusinessModeChanged={refreshBusinessModeContext}/>;
 return <div className="app">{globalToast&&<div className={"global-toast "+globalToast.type} role="status" aria-live="polite"><span className="global-toast-icon" aria-hidden="true">{globalToast.type==="error"?"!":"✓"}</span><span>{globalToast.message}</span><button type="button" aria-label="Dismiss notification" onClick={()=>setGlobalToast(null)}>×</button></div>}<header className="topbar"><div className="brand" onClick={()=>go("dashboard")}><div className="logo"><span className="brand-mark">P</span></div><div><strong>Puravigal <em>POS</em></strong><span>Micro POS · Professional quality</span></div></div><div className="top-actions"><div className="account-area"><button className={"user-chip"+(accountOpen?" account-open":"")} onClick={()=>setAccountOpen(v=>!v)} aria-expanded={accountOpen}><span className="user-avatar">{String(currentUser.display_name||currentUser.email||"O").trim().charAt(0).toUpperCase()}</span><span className="user-identity"><b>{currentUser.display_name||"Owner"}</b><small>{currentUser.role==="owner"?"Super Admin":"Normal User"}</small></span><span className="account-chevron">⌄</span></button>{accountOpen&&<><button className="account-dismiss" aria-label="Close account menu" onClick={()=>setAccountOpen(false)}></button><div className="account-menu"><div className="account-menu-profile"><strong>{currentUser.display_name||"Owner"}</strong><small>{currentUser.email||""}</small></div>{isSuperAdmin&&<button onClick={()=>{addUserIntent.current=true;setAddUserOpen(true);setAccountOpen(false);}}><NavIcon name="customers"/>Add user</button>}{isSuperAdmin&&<button onClick={()=>go("settings")}><NavIcon name="settings"/>Account & business settings</button>}<button className="account-signout" onClick={logout}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M10 17l5-5-5-5M15 12H3"/><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/></svg>Sign out</button></div></>}</div></div></header><main><div className="mobile-head"><p className="eyebrow">PURAVIGAL POS</p><h1>{modules.find(x=>x.id===safeActive)?.label}</h1></div><section className="workspace-shell"><aside className="sidebar"><div className="side-title">Workspace</div>{visibleModules.map(m=><button key={m.id} className={safeActive===m.id?"side-item selected":"side-item"} onClick={()=>go(m.id)}><span className="side-icon"><NavIcon name={m.icon}/></span>{m.label}</button>)}</aside><div className="content">{content}</div></section></main><nav className="bottom-nav">{visibleModules.slice(0,5).map(m=><button key={m.id} className={safeActive===m.id?"selected":""} onClick={()=>go(m.id)}><span className="side-icon"><NavIcon name={m.icon}/></span><small>{m.label}</small></button>)}</nav>{authReady&&isSuperAdmin&&addUserIntent.current&&addUserOpen&&<AddUserModal onClose={()=>{addUserIntent.current=false;setAddUserOpen(false);}} onCreated={()=>{addUserIntent.current=false;setAddUserOpen(false);setTeamRefresh(v=>v+1);}}/>}{authReady&&isSuperAdmin&&upgradeOpen&&<RazorpayUpgrade user={currentUser} onClose={()=>setUpgradeOpen(false)}/>}</div>
}
