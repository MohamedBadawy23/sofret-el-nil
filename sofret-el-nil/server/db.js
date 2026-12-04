'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const file = process.env.DB_FILE || path.join(DATA_DIR, 'restaurant.db');
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
  email TEXT, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'customer',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS categories(
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, icon TEXT DEFAULT '🍽️', sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS items(
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  name TEXT NOT NULL, description TEXT DEFAULT '', price REAL NOT NULL, emoji TEXT DEFAULT '🍽️',
  available INTEGER NOT NULL DEFAULT 1, popular INTEGER NOT NULL DEFAULT 0, sort INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS orders(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'new', type TEXT NOT NULL, address TEXT, phone TEXT NOT NULL,
  notes TEXT DEFAULT '', subtotal INTEGER NOT NULL, delivery_fee INTEGER NOT NULL, total INTEGER NOT NULL,
  payment_method TEXT NOT NULL, payment_status TEXT NOT NULL DEFAULT 'unpaid', payment_ref TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE IF NOT EXISTS order_items(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  item_id INTEGER, name TEXT NOT NULL, price INTEGER NOT NULL, qty INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS order_events(
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status TEXT NOT NULL, at TEXT NOT NULL DEFAULT (datetime('now')), by_user INTEGER);
CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
`);

const DEFAULTS = {
  name: 'سفرة النيل', phone: '01000000000', address: 'القاهرة، مصر',
  open_time: '11:00', close_time: '01:00', force_closed: '0',
  delivery_fee: '25', min_order: '80', pickup_enabled: '1', delivery_enabled: '1',
  cod_enabled: '1', card_enabled: '0', wallet_enabled: '1',
  wallet_number: '', wallet_instructions: 'حوّل المبلغ على الرقم ده (انستا باي / محفظة) واكتب رقم العملية عند الطلب.',
  tax_percent: '0', telegram_notice: '0'
};
for (const [k, v] of Object.entries(DEFAULTS))
  db.prepare('INSERT OR IGNORE INTO settings(k,v) VALUES(?,?)').run(k, v);

function getSettings() {
  const o = {};
  for (const r of db.prepare('SELECT k,v FROM settings').all()) o[r.k] = r.v;
  return o;
}
function setSetting(k, v) {
  db.prepare('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, String(v));
}

// ---- passwords (scrypt) ----
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${h.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, s, h] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64);
  const real = Buffer.from(h, 'hex');
  return calc.length === real.length && crypto.timingSafeEqual(calc, real);
}

// signing secret: env or persisted random
let secret = process.env.SESSION_SECRET;
if (!secret) {
  const r = db.prepare("SELECT v FROM settings WHERE k='_secret'").get();
  if (r) secret = r.v; else { secret = crypto.randomBytes(32).toString('hex'); setSetting('_secret', secret); }
}

function seed() {
  if (db.prepare('SELECT COUNT(*) c FROM categories').get().c > 0) return;
  const cats = [
    ['المشويات', '🍖'], ['الأطباق الشعبية', '🍲'], ['السندوتشات', '🥙'],
    ['المقبلات والسلطات', '🥗'], ['الحلويات', '🍮'], ['المشروبات', '🥤']
  ];
  const ic = db.prepare('INSERT INTO categories(name,icon,sort) VALUES(?,?,?)');
  cats.forEach((c, i) => ic.run(c[0], c[1], i));
  const items = [
    [1, 'كباب مشوي (نصف كيلو)', 'كباب لحم بلدي مشوي على الفحم مع أرز وسلطة وطحينة', 280, '🍢', 1],
    [1, 'كفتة مشوية (نصف كيلو)', 'كفتة طازجة متبلة بالبقدونس والبصل، تقدم مع أرز وعيش', 240, '🍖', 1],
    [1, 'ريش ضاني', 'ريش ضاني مشوية بتتبيلة خاصة', 360, '🥩', 0],
    [1, 'فراخ مشوية (نصف فرخة)', 'نصف فرخة مشوية على الفحم مع أرز ومخلل', 130, '🍗', 1],
    [1, 'ميكس جريل', 'كباب وكفتة وفراخ وطرب، يكفي شخصين', 420, '🔥', 1],
    [2, 'كشري مصري', 'كشري بالعدس والمكرونة والحمص والتقلية والصلصة الحارة', 55, '🍝', 1],
    [2, 'ملوخية بالفراخ', 'ملوخية خضراء مع نصف فرخة وأرز أبيض', 120, '🥣', 1],
    [2, 'محشي مشكل', 'كرنب وورق عنب وفلفل وكوسة بحشو الأرز', 95, '🫑', 0],
    [2, 'طاجن بامية باللحمة', 'بامية بالصلصة واللحم الضاني في طاجن فخار', 160, '🍲', 0],
    [2, 'فتة لحمة', 'أرز وعيش مقرمش وخل وثوم ولحمة ضاني', 185, '🍛', 1],
    [3, 'ساندوتش شاورما فراخ', 'شاورما فراخ بالثومية والمخلل', 60, '🌯', 1],
    [3, 'ساندوتش كبدة إسكندراني', 'كبدة بتتبيلة إسكندراني حارة', 50, '🥙', 0],
    [3, 'بيف برجر', 'برجر لحم 150 جرام مع جبنة وخس وطماطم وبطاطس', 110, '🍔', 1],
    [3, 'فلافل (ساندوتش)', 'فلافل طازجة بالطحينة والسلطة', 25, '🧆', 0],
    [4, 'سلطة خضراء', 'خس وخيار وطماطم وجرجير بصلصة الليمون', 35, '🥗', 0],
    [4, 'بابا غنوج', 'باذنجان مشوي بالطحينة وزيت الزيتون', 40, '🍆', 0],
    [4, 'حمص بالطحينة', 'حمص ناعم مع زيت الزيتون', 40, '🧄', 0],
    [4, 'بطاطس مقلية', 'بطاطس مقرمشة مع صوص', 35, '🍟', 0],
    [5, 'أم علي', 'أم علي ساخنة بالمكسرات والقشطة', 65, '🍮', 1],
    [5, 'كنافة بالقشطة', 'كنافة ناعمة بالقشطة والقطر', 70, '🍯', 1],
    [5, 'بسبوسة', 'بسبوسة بالجوز الهندي', 40, '🍰', 0],
    [6, 'عصير مانجو', 'عصير مانجو طازج', 45, '🥭', 1],
    [6, 'ليمون بالنعناع', 'ليمون طازج بالنعناع', 35, '🍋', 0],
    [6, 'شاي بالنعناع', 'شاي مصري بالنعناع', 20, '🍵', 0],
    [6, 'مياه معدنية', 'زجاجة صغيرة', 10, '💧', 0]
  ];
  const ii = db.prepare('INSERT INTO items(category_id,name,description,price,emoji,popular,sort) VALUES(?,?,?,?,?,?,?)');
  items.forEach((it, i) => ii.run(it[0], it[1], it[2], it[3], it[4], it[5], i));
}
seed();

// bootstrap admin
function bootstrapAdmin() {
  if (db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c > 0) return;
  const phone = process.env.ADMIN_PHONE || '01000000000';
  let pw = process.env.ADMIN_PASSWORD;
  let generated = false;
  if (!pw) { pw = crypto.randomBytes(9).toString('base64url'); generated = true; }
  db.prepare('INSERT INTO users(name,phone,password_hash,role) VALUES(?,?,?,?)')
    .run('مدير المطعم', phone, hashPassword(pw), 'admin');
  console.log(`[setup] تم إنشاء حساب المدير. الهاتف: ${phone}` + (generated ? ` | كلمة المرور المؤقتة: ${pw} (غيّرها فوراً)` : ''));
}
bootstrapAdmin();

module.exports = { db, getSettings, setSetting, hashPassword, verifyPassword, secret };
