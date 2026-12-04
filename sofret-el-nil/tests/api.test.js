'use strict';
const os = require('node:os'), path = require('node:path'), fs = require('node:fs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rest-'));
process.env.DATA_DIR = tmp; process.env.ADMIN_PHONE = '01099999999'; process.env.ADMIN_PASSWORD = 'AdminPass123'; process.env.ORDER_RATE_MAX = '1000';
const test = require('node:test'), assert = require('node:assert/strict');
const { server } = require('../server/index.js');
const { isOpen, normPhone } = require('../server/lib.js');

let base;
test.before(() => new Promise((r) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); })));
test.after(() => server.close());

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body) {
    const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie: this.cookie }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0];
    return { status: r.status, body: await r.json() };
  }
}
const admin = new Client(), cust = new Client(), staff = new Client(), other = new Client();

test('phone normalization and opening hours (overnight)', () => {
  assert.equal(normPhone('+20 111 600 9762'), '01116009762');
  const s = { open_time: '11:00', close_time: '01:00', force_closed: '0' };
  assert.equal(isOpen(s, new Date('2026-12-04T10:00:00Z')), true);   // 12:00 Cairo
  assert.equal(isOpen(s, new Date('2026-12-04T22:30:00Z')), true);   // 00:30 Cairo
});
test('overnight window closes mid-morning', () => {
  const s = { open_time: '11:00', close_time: '01:00', force_closed: '0' };
  assert.equal(isOpen(s, new Date('2026-12-04T05:00:00Z')), false);  // 07:00 Cairo
  assert.equal(isOpen({ ...s, force_closed: '1' }, new Date('2026-12-04T10:00:00Z')), false);
});

test('admin login, wrong password rejected', async () => {
  assert.equal((await new Client().req('POST', '/api/auth/login', { phone: '01099999999', password: 'bad' })).status, 401);
  const r = await admin.req('POST', '/api/auth/login', { phone: '01099999999', password: 'AdminPass123' });
  assert.equal(r.status, 200); assert.equal(r.body.user.role, 'admin');
  // keep the restaurant open for tests
  assert.equal((await admin.req('PUT', '/api/admin/settings', { open_time: '00:00', close_time: '00:00', force_closed: false, wallet_number: '01012345678' })).status, 200);
});

test('registration validation and roles', async () => {
  assert.equal((await cust.req('POST', '/api/auth/register', { name: 'أحمد', phone: '123', password: 'longpassword' })).status, 400);
  assert.equal((await cust.req('POST', '/api/auth/register', { name: 'أحمد', phone: '01111111111', password: 'short' })).status, 400);
  const r = await cust.req('POST', '/api/auth/register', { name: 'أحمد', phone: '01111111111', password: 'longpassword' });
  assert.equal(r.status, 201); assert.equal(r.body.user.role, 'customer');
  assert.equal((await new Client().req('POST', '/api/auth/register', { name: 'x', phone: '01111111111', password: 'longpassword' })).status, 409);
  assert.equal((await other.req('POST', '/api/auth/register', { name: 'منى', phone: '01222222222', password: 'longpassword' })).status, 201);
});

test('customer cannot reach staff/admin APIs; anonymous cannot order', async () => {
  assert.equal((await cust.req('GET', '/api/admin/stats')).status, 403);
  assert.equal((await cust.req('GET', '/api/staff/orders')).status, 403);
  assert.equal((await cust.req('PUT', '/api/admin/settings', { name: 'hack' })).status, 403);
  assert.equal((await new Client().req('POST', '/api/orders', {})).status, 401);
  assert.equal((await new Client().req('GET', '/api/admin/users')).status, 401);
});

test('tampered cookie is rejected', async () => {
  const c = new Client(); c.cookie = cust.cookie.slice(0, -3) + 'abc';
  assert.equal((await c.req('GET', '/api/me')).body.user, null);
});

let orderId;
test('order uses server-side prices and fees', async () => {
  const menu = (await cust.req('GET', '/api/menu')).body;
  const kosh = menu.items.find((i) => i.name.includes('كشري'));
  const r = await cust.req('POST', '/api/orders', { type: 'delivery', address: 'شارع التحرير 5', phone: '01111111111', payment_method: 'cod', items: [{ id: kosh.id, qty: 2, price: 1 }] });
  assert.equal(r.status, 201);
  assert.equal(r.body.order.subtotal, kosh.price * 2);
  assert.equal(r.body.order.total, kosh.price * 2 + menu.settings.delivery_fee);
  orderId = r.body.order.id;
});
test('order validation: min order, bad qty, unavailable item, missing address, wallet ref, card disabled', async () => {
  const menu = (await cust.req('GET', '/api/menu')).body; const water = menu.items.find((i) => i.name.includes('مياه'));
  const base = { type: 'delivery', address: 'x', phone: '01111111111', payment_method: 'cod' };
  assert.equal((await cust.req('POST', '/api/orders', { ...base, items: [{ id: water.id, qty: 1 }] })).status, 400);
  assert.equal((await cust.req('POST', '/api/orders', { ...base, items: [{ id: water.id, qty: -3 }] })).status, 400);
  assert.equal((await cust.req('POST', '/api/orders', { ...base, items: [{ id: 99999, qty: 1 }] })).status, 400);
  assert.equal((await cust.req('POST', '/api/orders', { ...base, address: '', items: [{ id: menu.items[0].id, qty: 1 }] })).status, 400);
  assert.equal((await cust.req('POST', '/api/orders', { ...base, payment_method: 'wallet', items: [{ id: menu.items[0].id, qty: 1 }] })).status, 400);
  assert.equal((await cust.req('POST', '/api/orders', { ...base, payment_method: 'card', items: [{ id: menu.items[0].id, qty: 1 }] })).status, 400);
});
test('order privacy: another customer cannot read it', async () => {
  assert.equal((await other.req('GET', `/api/orders/${orderId}`)).status, 404);
  assert.equal((await cust.req('GET', `/api/orders/${orderId}`)).status, 200);
  assert.equal((await other.req('POST', `/api/orders/${orderId}/cancel`)).status, 404);
});

test('admin creates staff; staff moves order through the flow; cod paid on delivery', async () => {
  assert.equal((await admin.req('POST', '/api/admin/users', { name: 'موظف', phone: '01533333333', password: 'staffpass123', role: 'staff' })).status, 201);
  assert.equal((await staff.req('POST', '/api/auth/login', { phone: '01533333333', password: 'staffpass123' })).status, 200);
  assert.equal((await staff.req('GET', '/api/admin/stats')).status, 403);
  assert.ok((await staff.req('GET', '/api/staff/orders?status=active')).body.orders.some((o) => o.id === orderId));
  assert.equal((await staff.req('PATCH', `/api/staff/orders/${orderId}`, { status: 'ready' })).status, 400); // not in delivery flow
  for (const s of ['confirmed', 'preparing', 'out_for_delivery', 'delivered'])
    assert.equal((await staff.req('PATCH', `/api/staff/orders/${orderId}`, { status: s })).body.order.status, s);
  const o = (await cust.req('GET', `/api/orders/${orderId}`)).body.order;
  assert.equal(o.payment_status, 'paid'); assert.equal(o.events.length, 5);
  assert.equal((await staff.req('PATCH', `/api/staff/orders/${orderId}`, { status: 'cancelled' })).status, 400);
});

test('customer can cancel only while new', async () => {
  const menu = (await cust.req('GET', '/api/menu')).body;
  const mk = async () => (await cust.req('POST', '/api/orders', { type: 'pickup', phone: '01111111111', payment_method: 'cod', items: [{ id: menu.items[0].id, qty: 1 }, { id: menu.items[1].id, qty: 1 }] })).body.order.id;
  const a = await mk(); assert.equal((await cust.req('POST', `/api/orders/${a}/cancel`)).body.order.status, 'cancelled');
  const b = await mk(); await staff.req('PATCH', `/api/staff/orders/${b}`, { status: 'confirmed' });
  assert.equal((await cust.req('POST', `/api/orders/${b}/cancel`)).status, 400);
});

test('closed restaurant rejects orders', async () => {
  await admin.req('PUT', '/api/admin/settings', { force_closed: true });
  const menu = (await cust.req('GET', '/api/menu')).body; assert.equal(menu.settings.open, false);
  assert.equal((await cust.req('POST', '/api/orders', { type: 'pickup', phone: '01111111111', payment_method: 'cod', items: [{ id: menu.items[0].id, qty: 1 }] })).status, 400);
  await admin.req('PUT', '/api/admin/settings', { force_closed: false });
});

test('admin menu CRUD changes the public menu and price used by orders', async () => {
  const c = (await admin.req('GET', '/api/admin/menu')).body.categories[0];
  const r = await admin.req('POST', '/api/admin/items', { category_id: c.id, name: 'صنف تجريبي', price: 150, emoji: '🍕', available: true });
  assert.equal(r.status, 201);
  assert.ok((await cust.req('GET', '/api/menu')).body.items.some((i) => i.id === r.body.id));
  await admin.req('PUT', `/api/admin/items/${r.body.id}`, { category_id: c.id, name: 'صنف تجريبي', price: 175, available: true });
  const o = await cust.req('POST', '/api/orders', { type: 'pickup', phone: '01111111111', payment_method: 'cod', items: [{ id: r.body.id, qty: 1 }] });
  assert.equal(o.body.order.total, 175);
  await admin.req('PUT', `/api/admin/items/${r.body.id}`, { category_id: c.id, name: 'صنف تجريبي', price: 175, available: false });
  assert.equal((await cust.req('POST', '/api/orders', { type: 'pickup', phone: '01111111111', payment_method: 'cod', items: [{ id: r.body.id, qty: 1 }] })).status, 400);
  assert.equal((await admin.req('GET', '/api/admin/stats')).body.today.n >= 2, true);
});

test('wallet payment needs reference; staff confirms payment', async () => {
  const menu = (await cust.req('GET', '/api/menu')).body; assert.equal(menu.settings.wallet_enabled, true);
  const r = await cust.req('POST', '/api/orders', { type: 'pickup', phone: '01111111111', payment_method: 'wallet', payment_ref: 'TX12345', items: [{ id: menu.items[0].id, qty: 1 }, { id: menu.items[1].id, qty: 1 }] });
  assert.equal(r.status, 201); assert.equal(r.body.order.payment_status, 'unpaid');
  assert.equal((await staff.req('PATCH', `/api/staff/orders/${r.body.order.id}`, { payment_status: 'paid' })).body.order.payment_status, 'paid');
});

test('assistant answers from the live menu', async () => {
  const ask = async (m) => (await cust.req('POST', '/api/assistant', { message: m })).body.reply;
  assert.match(await ask('بكام الكشري؟'), /55/);
  assert.match(await ask('مواعيدكم ايه'), /00:00/);
  assert.match(await ask('عندكم بيتزا؟'), /مفيش بيتزا/);
  assert.match(await ask('عايز حلويات'), /كنافة/);
});

test('paymob webhook is inert without configuration; privacy: password never returned', async () => {
  assert.equal((await new Client().req('POST', '/api/payments/paymob/webhook?hmac=x', { obj: {} })).status, 404);
  assert.ok(!JSON.stringify((await admin.req('GET', '/api/admin/users')).body).includes('scrypt'));
});

test('cross-origin writes blocked; static page and path traversal', async () => {
  const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{}' });
  assert.equal(r.status, 403);
  const h = await fetch(base + '/'); assert.equal(h.status, 200); assert.match(await h.text(), /سفرة النيل/);
  const t = await fetch(base + '/..%2f..%2fpackage.json'); assert.notEqual((await t.text()).includes('"name": "sofret-el-nil"'), true);
});
