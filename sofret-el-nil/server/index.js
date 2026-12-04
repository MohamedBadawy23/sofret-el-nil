'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { db, getSettings, setSetting, hashPassword, verifyPassword } = require('./db');
const L = require('./lib');
const { answer } = require('./assistant');

const PUBLIC = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };
const IS_PROD = process.env.NODE_ENV === 'production';

class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const bad = (m) => new HttpError(400, m);

async function readJson(req) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > 100_000) throw bad('الطلب كبير جداً'); chunks.push(c); }
  if (!n) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw bad('بيانات غير صالحة'); }
}

function send(res, code, obj, headers = {}) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(obj));
}
function secHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src https://accept.paymob.com; form-action 'self'");
  if (IS_PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
}

function currentUser(req) {
  const p = L.verify(L.parseCookies(req.headers.cookie).sid);
  if (!p) return null;
  const u = db.prepare('SELECT id,name,phone,email,role,active FROM users WHERE id=?').get(p.id);
  return u && u.active ? u : null;
}
function sessionCookie(user) {
  const t = L.sign({ id: user.id, exp: Date.now() + 14 * 864e5 });
  return `sid=${encodeURIComponent(t)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${14 * 86400}${IS_PROD ? '; Secure' : ''}`;
}
const clearCookie = () => `sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${IS_PROD ? '; Secure' : ''}`;
const ip = (req) => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

const need = (ctx, ...roles) => {
  if (!ctx.user) throw new HttpError(401, 'سجّل دخولك الأول');
  if (roles.length && !roles.includes(ctx.user.role)) throw new HttpError(403, 'غير مسموح');
};
const str = (v, max, name, required = true) => {
  const s = String(v ?? '').trim();
  if (required && !s) throw bad(`${name} مطلوب`);
  if (s.length > max) throw bad(`${name} طويل جداً`);
  return s;
};

function loadOrder(id) {
  const o = db.prepare('SELECT o.*, u.name customer_name FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=?').get(id);
  if (!o) return null;
  o.items = db.prepare('SELECT name,price,qty FROM order_items WHERE order_id=?').all(id);
  o.events = db.prepare('SELECT status,at FROM order_events WHERE order_id=? ORDER BY id').all(id);
  return o;
}
function pushOrder(order) {
  const pub = { id: order.id, status: order.status, payment_status: order.payment_status };
  L.broadcast('order', pub, (c) => c.userId === order.user_id);
  L.broadcast('staff-order', { ...pub, total: order.total, type: order.type }, (c) => c.staff);
}

// ---------- routes ----------
const routes = [];
const route = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler });

route('GET', '/api/health', async () => ({ ok: true }));

// auth
route('POST', '/api/auth/register', async (ctx) => {
  if (!L.rateLimit('reg:' + ctx.ip, 10, 3600e3)) throw new HttpError(429, 'محاولات كتير، جرّب بعد شوية');
  const b = ctx.body;
  const name = str(b.name, 60, 'الاسم');
  const phone = L.normPhone(b.phone);
  if (!L.validPhone(phone)) throw bad('رقم الموبايل غير صحيح');
  const pw = String(b.password || '');
  if (pw.length < 8 || pw.length > 100) throw bad('كلمة المرور لازم تكون 8 أحرف على الأقل');
  if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) throw new HttpError(409, 'الرقم مسجل قبل كده');
  const r = db.prepare('INSERT INTO users(name,phone,password_hash,role) VALUES(?,?,?,?)').run(name, phone, hashPassword(pw), 'customer');
  const u = db.prepare('SELECT id,name,phone,role FROM users WHERE id=?').get(r.lastInsertRowid);
  return { status: 201, headers: { 'set-cookie': sessionCookie(u) }, body: { user: u } };
});
route('POST', '/api/auth/login', async (ctx) => {
  if (!L.rateLimit('login:' + ctx.ip, 15, 15 * 60e3)) throw new HttpError(429, 'محاولات كتير، جرّب بعد شوية');
  const phone = L.normPhone(ctx.body.phone);
  if (!L.rateLimit('loginp:' + phone, 8, 15 * 60e3)) throw new HttpError(429, 'محاولات كتير، جرّب بعد شوية');
  const u = db.prepare('SELECT * FROM users WHERE phone=?').get(phone);
  const ok = u ? verifyPassword(String(ctx.body.password || ''), u.password_hash) : (verifyPassword('x', 'scrypt$00$00'), false);
  if (!ok || !u.active) throw new HttpError(401, 'الرقم أو كلمة المرور غلط');
  return { headers: { 'set-cookie': sessionCookie(u) }, body: { user: { id: u.id, name: u.name, phone: u.phone, role: u.role } } };
});
route('POST', '/api/auth/logout', async () => ({ headers: { 'set-cookie': clearCookie() }, body: { ok: true } }));
route('GET', '/api/me', async (ctx) => ({ user: ctx.user }));
route('POST', '/api/me/password', async (ctx) => {
  need(ctx);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(ctx.user.id);
  if (!verifyPassword(String(ctx.body.current || ''), u.password_hash)) throw new HttpError(401, 'كلمة المرور الحالية غلط');
  const n = String(ctx.body.next || '');
  if (n.length < 8) throw bad('كلمة المرور الجديدة قصيرة');
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(n), u.id);
  return { ok: true };
});

// public menu
route('GET', '/api/menu', async () => {
  const s = getSettings();
  const pub = { name: s.name, phone: s.phone, address: s.address, open_time: s.open_time, close_time: s.close_time, open: L.isOpen(s),
    delivery_fee: +s.delivery_fee, min_order: +s.min_order, pickup_enabled: s.pickup_enabled === '1', delivery_enabled: s.delivery_enabled === '1',
    cod_enabled: s.cod_enabled === '1', wallet_enabled: s.wallet_enabled === '1' && !!s.wallet_number, wallet_number: s.wallet_number,
    wallet_instructions: s.wallet_instructions, card_enabled: s.card_enabled === '1' && paymobReady() };
  return { settings: pub,
    categories: db.prepare('SELECT * FROM categories ORDER BY sort,id').all(),
    items: db.prepare('SELECT id,category_id,name,description,price,emoji,popular FROM items WHERE available=1 ORDER BY sort,id').all() };
});

route('POST', '/api/assistant', async (ctx) => {
  if (!L.rateLimit('ai:' + ctx.ip, 40, 600e3)) throw new HttpError(429, 'استنى شوية');
  return { reply: answer(ctx.body.message, { userId: ctx.user?.id }) };
});

// ---------- orders ----------
const paymobReady = () => !!(process.env.PAYMOB_API_KEY && process.env.PAYMOB_INTEGRATION_ID && process.env.PAYMOB_IFRAME_ID && process.env.PAYMOB_HMAC);

route('POST', '/api/orders', async (ctx) => {
  need(ctx);
  if (!L.rateLimit('order:' + ctx.user.id, +(process.env.ORDER_RATE_MAX || 20), 3600e3)) throw new HttpError(429, 'طلبات كتير في وقت قصير');
  const s = getSettings(), b = ctx.body;
  if (!L.isOpen(s)) throw bad('المطعم مقفول دلوقتي');
  const type = b.type === 'pickup' ? 'pickup' : 'delivery';
  if (type === 'delivery' && s.delivery_enabled !== '1') throw bad('التوصيل غير متاح حالياً');
  if (type === 'pickup' && s.pickup_enabled !== '1') throw bad('الاستلام من المطعم غير متاح حالياً');
  const method = String(b.payment_method);
  if (!['cod', 'wallet', 'card'].includes(method)) throw bad('طريقة دفع غير صحيحة');
  if (method === 'cod' && s.cod_enabled !== '1') throw bad('الدفع عند الاستلام غير متاح');
  if (method === 'wallet' && !(s.wallet_enabled === '1' && s.wallet_number)) throw bad('التحويل غير متاح');
  if (method === 'card' && !(s.card_enabled === '1' && paymobReady())) throw bad('الدفع بالكارت غير متاح');
  const phone = L.normPhone(b.phone || ctx.user.phone);
  if (!L.validPhone(phone)) throw bad('رقم الموبايل غير صحيح');
  const address = type === 'delivery' ? str(b.address, 300, 'العنوان') : null;
  const notes = str(b.notes, 300, 'الملاحظات', false);
  const ref = method === 'wallet' ? str(b.payment_ref, 60, 'رقم عملية التحويل') : null;
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 40) throw bad('السلة فاضية');

  let subtotal = 0; const lines = [];
  for (const it of b.items) {
    const qty = Math.floor(+it.qty);
    if (!(qty >= 1 && qty <= 50)) throw bad('كمية غير صحيحة');
    const row = db.prepare('SELECT * FROM items WHERE id=?').get(+it.id);
    if (!row || !row.available) throw bad('صنف غير متاح: ' + (row ? row.name : it.id));
    const price = Math.round(row.price * 100) / 100;
    subtotal += price * qty; lines.push({ id: row.id, name: row.name, price, qty });
  }
  subtotal = Math.round(subtotal);
  if (subtotal < +s.min_order) throw bad(`الحد الأدنى للطلب ${s.min_order} ج`);
  const fee = type === 'delivery' ? Math.round(+s.delivery_fee) : 0;
  const total = subtotal + fee;

  db.exec('BEGIN');
  let id;
  try {
    const r = db.prepare('INSERT INTO orders(user_id,type,address,phone,notes,subtotal,delivery_fee,total,payment_method,payment_ref,payment_status) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(ctx.user.id, type, address, phone, notes, subtotal, fee, total, method, ref, 'unpaid');
    id = Number(r.lastInsertRowid);
    const ins = db.prepare('INSERT INTO order_items(order_id,item_id,name,price,qty) VALUES(?,?,?,?,?)');
    for (const l of lines) ins.run(id, l.id, l.name, Math.round(l.price), l.qty);
    db.prepare('INSERT INTO order_events(order_id,status) VALUES(?,?)').run(id, 'new');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }

  const order = loadOrder(id);
  pushOrder(order);
  L.notifyTelegram(`🔔 طلب جديد #${id}\n${order.items.map((i) => `${i.qty}× ${i.name}`).join('\n')}\nالإجمالي: ${total} ج (${type === 'delivery' ? 'توصيل' : 'استلام'})\nالدفع: ${method}\nالهاتف: ${phone}`);
  let payment_url = null;
  if (method === 'card') payment_url = await paymobCheckout(order, ctx.user).catch((e) => { console.error('paymob', e.message); return null; });
  return { status: 201, body: { order, payment_url } };
});

route('GET', '/api/orders/mine', async (ctx) => {
  need(ctx);
  const rows = db.prepare('SELECT id FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 50').all(ctx.user.id);
  return { orders: rows.map((r) => loadOrder(r.id)) };
});
route('GET', '/api/orders/stream', async (ctx) => {
  need(ctx);
  ctx.res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
  ctx.res.write('retry: 3000\n\n');
  const staff = ['staff', 'admin'].includes(ctx.user.role);
  L.addClient(ctx.res, { userId: ctx.user.id, staff });
  return { streamed: true };
});
route('GET', '/api/orders/:id', async (ctx) => {
  need(ctx);
  const o = loadOrder(+ctx.params.id);
  if (!o || (o.user_id !== ctx.user.id && !['staff', 'admin'].includes(ctx.user.role))) throw new HttpError(404, 'الطلب غير موجود');
  return { order: o };
});
route('POST', '/api/orders/:id/cancel', async (ctx) => {
  need(ctx);
  const o = loadOrder(+ctx.params.id);
  if (!o || o.user_id !== ctx.user.id) throw new HttpError(404, 'الطلب غير موجود');
  if (o.status !== 'new') throw bad('مش ممكن تلغي الطلب بعد تأكيده، كلّم المطعم');
  setStatus(o, 'cancelled', ctx.user.id);
  return { order: loadOrder(o.id) };
});

function setStatus(o, status, by) {
  db.prepare("UPDATE orders SET status=?, updated_at=datetime('now') WHERE id=?").run(status, o.id);
  db.prepare('INSERT INTO order_events(order_id,status,by_user) VALUES(?,?,?)').run(o.id, status, by);
  if (status === 'delivered' && o.payment_method === 'cod') db.prepare("UPDATE orders SET payment_status='paid' WHERE id=?").run(o.id);
  pushOrder(loadOrder(o.id));
}

// ---------- staff ----------
route('GET', '/api/staff/orders', async (ctx) => {
  need(ctx, 'staff', 'admin');
  const st = ctx.query.get('status');
  const rows = st === 'active'
    ? db.prepare("SELECT id FROM orders WHERE status NOT IN ('delivered','cancelled') ORDER BY id DESC LIMIT 200").all()
    : db.prepare('SELECT id FROM orders ORDER BY id DESC LIMIT 100').all();
  return { orders: rows.map((r) => loadOrder(r.id)) };
});
route('PATCH', '/api/staff/orders/:id', async (ctx) => {
  need(ctx, 'staff', 'admin');
  const o = loadOrder(+ctx.params.id);
  if (!o) throw new HttpError(404, 'الطلب غير موجود');
  const { status, payment_status } = ctx.body;
  if (payment_status !== undefined) {
    if (!['paid', 'unpaid'].includes(payment_status)) throw bad('حالة دفع غير صحيحة');
    db.prepare('UPDATE orders SET payment_status=? WHERE id=?').run(payment_status, o.id);
  }
  if (status !== undefined) {
    const flow = L.STATUS_FLOW[o.type];
    if (status !== 'cancelled' && !flow.includes(status)) throw bad('حالة غير صحيحة');
    if (['delivered', 'cancelled'].includes(o.status)) throw bad('الطلب منتهي');
    setStatus(o, status, ctx.user.id);
  } else pushOrder(loadOrder(o.id));
  return { order: loadOrder(o.id) };
});

// ---------- admin ----------
route('GET', '/api/admin/stats', async (ctx) => {
  need(ctx, 'admin');
  const day = "date(created_at,'+2 hours')=date('now','+2 hours')";
  const today = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(total),0) revenue FROM orders WHERE status!='cancelled' AND ${day}`).get();
  const week = db.prepare("SELECT date(created_at,'+2 hours') d, COUNT(*) n, SUM(total) revenue FROM orders WHERE status!='cancelled' AND created_at>=datetime('now','-7 days') GROUP BY d ORDER BY d").all();
  const top = db.prepare("SELECT oi.name, SUM(oi.qty) qty, SUM(oi.qty*oi.price) revenue FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.status!='cancelled' GROUP BY oi.name ORDER BY qty DESC LIMIT 5").all();
  const open = db.prepare("SELECT COUNT(*) n FROM orders WHERE status NOT IN ('delivered','cancelled')").get().n;
  const customers = db.prepare("SELECT COUNT(*) n FROM users WHERE role='customer'").get().n;
  return { today, week, top, open, customers };
});
route('GET', '/api/admin/menu', async (ctx) => {
  need(ctx, 'admin');
  return { categories: db.prepare('SELECT * FROM categories ORDER BY sort,id').all(), items: db.prepare('SELECT * FROM items ORDER BY category_id,sort,id').all() };
});
function itemFields(b) {
  const price = +b.price;
  if (!(price >= 0 && price <= 100000)) throw bad('سعر غير صحيح');
  const cat = db.prepare('SELECT id FROM categories WHERE id=?').get(+b.category_id);
  if (!cat) throw bad('قسم غير موجود');
  return [cat.id, str(b.name, 80, 'الاسم'), str(b.description, 300, 'الوصف', false), price, str(b.emoji || '🍽️', 8, 'الرمز', false) || '🍽️', b.available ? 1 : 0, b.popular ? 1 : 0];
}
route('POST', '/api/admin/items', async (ctx) => {
  need(ctx, 'admin');
  const f = itemFields(ctx.body);
  const r = db.prepare('INSERT INTO items(category_id,name,description,price,emoji,available,popular) VALUES(?,?,?,?,?,?,?)').run(...f);
  return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
route('PUT', '/api/admin/items/:id', async (ctx) => {
  need(ctx, 'admin');
  const f = itemFields(ctx.body);
  const r = db.prepare('UPDATE items SET category_id=?,name=?,description=?,price=?,emoji=?,available=?,popular=? WHERE id=?').run(...f, +ctx.params.id);
  if (!r.changes) throw new HttpError(404, 'الصنف غير موجود');
  return { ok: true };
});
route('DELETE', '/api/admin/items/:id', async (ctx) => {
  need(ctx, 'admin');
  db.prepare('DELETE FROM items WHERE id=?').run(+ctx.params.id); return { ok: true };
});
route('POST', '/api/admin/categories', async (ctx) => {
  need(ctx, 'admin');
  const r = db.prepare('INSERT INTO categories(name,icon,sort) VALUES(?,?,?)').run(str(ctx.body.name, 60, 'الاسم'), str(ctx.body.icon || '🍽️', 8, 'الرمز', false) || '🍽️', 99);
  return { status: 201, body: { id: Number(r.lastInsertRowid) } };
});
route('DELETE', '/api/admin/categories/:id', async (ctx) => {
  need(ctx, 'admin');
  db.prepare('DELETE FROM categories WHERE id=?').run(+ctx.params.id); return { ok: true };
});
const SETTING_KEYS = ['name', 'phone', 'address', 'open_time', 'close_time', 'force_closed', 'delivery_fee', 'min_order', 'pickup_enabled', 'delivery_enabled', 'cod_enabled', 'card_enabled', 'wallet_enabled', 'wallet_number', 'wallet_instructions'];
route('GET', '/api/admin/settings', async (ctx) => {
  need(ctx, 'admin');
  const s = getSettings(); const o = {}; SETTING_KEYS.forEach((k) => { o[k] = s[k]; });
  return { settings: o, paymob_configured: paymobReady(), telegram_configured: !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID) };
});
route('PUT', '/api/admin/settings', async (ctx) => {
  need(ctx, 'admin');
  const b = ctx.body;
  for (const k of SETTING_KEYS) {
    if (b[k] === undefined) continue;
    let v = String(b[k]).trim();
    if (['open_time', 'close_time'].includes(k) && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw bad('الوقت لازم يكون بصيغة 11:00');
    if (['delivery_fee', 'min_order'].includes(k) && !(+v >= 0 && +v < 100000)) throw bad('رقم غير صحيح');
    if (/^(force_closed|pickup_enabled|delivery_enabled|cod_enabled|card_enabled|wallet_enabled)$/.test(k)) v = (b[k] === true || v === '1' || v === 'true') ? '1' : '0';
    if (v.length > 300) throw bad('قيمة طويلة');
    setSetting(k, v);
  }
  return { ok: true };
});
route('GET', '/api/admin/users', async (ctx) => {
  need(ctx, 'admin');
  return { users: db.prepare('SELECT id,name,phone,role,active,created_at FROM users ORDER BY id DESC LIMIT 300').all() };
});
route('POST', '/api/admin/users', async (ctx) => {
  need(ctx, 'admin');
  const phone = L.normPhone(ctx.body.phone);
  if (!L.validPhone(phone)) throw bad('رقم الموبايل غير صحيح');
  const pw = String(ctx.body.password || '');
  if (pw.length < 8) throw bad('كلمة المرور 8 أحرف على الأقل');
  const role = ctx.body.role === 'admin' ? 'admin' : 'staff';
  if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(phone)) throw new HttpError(409, 'الرقم مسجل');
  db.prepare('INSERT INTO users(name,phone,password_hash,role) VALUES(?,?,?,?)').run(str(ctx.body.name, 60, 'الاسم'), phone, hashPassword(pw), role);
  return { status: 201, body: { ok: true } };
});
route('PATCH', '/api/admin/users/:id', async (ctx) => {
  need(ctx, 'admin');
  const id = +ctx.params.id;
  if (id === ctx.user.id) throw bad('مش ممكن تعدّل حسابك من هنا');
  if (ctx.body.role !== undefined) {
    if (!['customer', 'staff', 'admin'].includes(ctx.body.role)) throw bad('دور غير صحيح');
    db.prepare('UPDATE users SET role=? WHERE id=?').run(ctx.body.role, id);
  }
  if (ctx.body.active !== undefined) db.prepare('UPDATE users SET active=? WHERE id=?').run(ctx.body.active ? 1 : 0, id);
  return { ok: true };
});

// ---------- Paymob (يحتاج حساب تاجر؛ غير مفعّل بدون المفاتيح) ----------
async function paymobCheckout(order, user) {
  if (!paymobReady()) return null;
  const j = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); };
  const base = 'https://accept.paymob.com/api';
  const { token } = await j(`${base}/auth/tokens`, { api_key: process.env.PAYMOB_API_KEY });
  const cents = order.total * 100;
  const reg = await j(`${base}/ecommerce/orders`, { auth_token: token, delivery_needed: false, amount_cents: cents, currency: 'EGP', merchant_order_id: `${order.id}-${Date.now()}`, items: [] });
  db.prepare('UPDATE orders SET payment_ref=? WHERE id=?').run(String(reg.id), order.id);
  const [first, ...rest] = user.name.split(' ');
  const pk = await j(`${base}/acceptance/payment_keys`, { auth_token: token, amount_cents: cents, expiration: 3600, order_id: reg.id, currency: 'EGP', integration_id: +process.env.PAYMOB_INTEGRATION_ID,
    billing_data: { first_name: first || 'عميل', last_name: rest.join(' ') || 'NA', email: user.email || 'na@example.com', phone_number: order.phone, apartment: 'NA', floor: 'NA', street: 'NA', building: 'NA', shipping_method: 'NA', postal_code: 'NA', city: 'Cairo', country: 'EG', state: 'NA' } });
  return `https://accept.paymob.com/api/acceptance/iframes/${process.env.PAYMOB_IFRAME_ID}?payment_token=${pk.token}`;
}
const HMAC_FIELDS = ['amount_cents', 'created_at', 'currency', 'error_occured', 'has_parent_transaction', 'id', 'integration_id', 'is_3d_secure', 'is_auth', 'is_capture', 'is_refunded', 'is_standalone_payment', 'is_voided', 'order.id', 'owner', 'pending', 'source_data.pan', 'source_data.sub_type', 'source_data.type', 'success'];
route('POST', '/api/payments/paymob/webhook', async (ctx) => {
  if (!paymobReady()) throw new HttpError(404, 'غير مفعّل');
  const hmac = ctx.query.get('hmac'); const obj = ctx.body.obj;
  if (!hmac || !obj) throw bad('بيانات ناقصة');
  const get = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
  const concat = HMAC_FIELDS.map((f) => String(get(obj, f) ?? '')).join('');
  const calc = crypto.createHmac('sha512', process.env.PAYMOB_HMAC).update(concat).digest('hex');
  const a = Buffer.from(calc), c = Buffer.from(String(hmac));
  if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) throw new HttpError(401, 'توقيع غير صحيح');
  const o = db.prepare('SELECT * FROM orders WHERE payment_ref=? AND payment_method=?').get(String(obj.order.id), 'card');
  if (o && obj.success === true && obj.amount_cents === o.total * 100) {
    db.prepare("UPDATE orders SET payment_status='paid' WHERE id=?").run(o.id); pushOrder(loadOrder(o.id));
  } else if (o && obj.success === false) { db.prepare("UPDATE orders SET payment_status='failed' WHERE id=?").run(o.id); pushOrder(loadOrder(o.id)); }
  return { ok: true };
});

// ---------- server ----------
function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  let file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC, 'index.html');
  const ext = path.extname(file);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  secHeaders(res);
  const url = new URL(req.url, 'http://x');
  try {
    if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, decodeURIComponent(url.pathname));
    const origin = req.headers.origin;
    if (origin && req.method !== 'GET' && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'مصدر غير مسموح');
    const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
    if (!r) throw new HttpError(404, 'غير موجود');
    const params = url.pathname.match(r.re).groups || {};
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readJson(req) : {};
    const ctx = { req, res, params, body, query: url.searchParams, user: currentUser(req), ip: ip(req) };
    const out = await r.handler(ctx);
    if (out && out.streamed) return;
    if (out && out.body) return send(res, out.status || 200, out.body, out.headers);
    if (out && out.headers) return send(res, 200, out.body || out, out.headers);
    send(res, 200, out);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.code, { error: e.message });
    console.error(e);
    send(res, 500, { error: 'حصل خطأ في السيرفر' });
  }
});

setInterval(() => L.broadcast('ping', {}), 25000).unref();

if (require.main === module) {
  const port = process.env.PORT || 3000;
  server.listen(port, () => console.log('listening on', port));
}
module.exports = { server };
