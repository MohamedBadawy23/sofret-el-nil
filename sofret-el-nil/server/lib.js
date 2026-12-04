'use strict';
const crypto = require('node:crypto');
const { secret } = require('./db');

const b64 = (b) => Buffer.from(b).toString('base64url');
function sign(payload) {
  const body = b64(JSON.stringify(payload));
  const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const calc = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac), c = Buffer.from(calc);
  if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!p.exp || p.exp < Date.now()) return null;
    return p;
  } catch { return null; }
}
function parseCookies(h) {
  const o = {};
  (h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return o;
}

// simple in-memory rate limiter
const hits = new Map();
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now); hits.set(key, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > windowMs) hits.delete(k);
  return arr.length <= max;
}

function normPhone(p) {
  let s = String(p || '').replace(/[\s\-+()]/g, '');
  s = s.replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
  if (s.startsWith('0020')) s = '0' + s.slice(4);
  else if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2);
  return s;
}
const validPhone = (s) => /^01[0125]\d{8}$/.test(s);

// opening hours in Cairo time
function cairoMinutes(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(d);
  const h = +parts.find((p) => p.type === 'hour').value % 24;
  const m = +parts.find((p) => p.type === 'minute').value;
  return h * 60 + m;
}
function isOpen(s, d = new Date()) {
  if (s.force_closed === '1') return false;
  const [oh, om] = s.open_time.split(':').map(Number);
  const [ch, cm] = s.close_time.split(':').map(Number);
  const o = oh * 60 + om, c = ch * 60 + cm, now = cairoMinutes(d);
  if (o === c) return true;
  return o < c ? now >= o && now < c : now >= o || now < c;
}

const STATUS_FLOW = {
  delivery: ['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'],
  pickup: ['new', 'confirmed', 'preparing', 'ready', 'delivered']
};
const STATUS_AR = { new: 'تم استلام الطلب', confirmed: 'تم تأكيد الطلب', preparing: 'جاري التحضير', ready: 'جاهز للاستلام', out_for_delivery: 'في الطريق إليك', delivered: 'تم التسليم', cancelled: 'ملغي' };

// SSE hub
const clients = new Set();
function addClient(res, meta) { const c = { res, ...meta }; clients.add(c); res.on('close', () => clients.delete(c)); return c; }
function broadcast(event, data, filter) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of clients) if (!filter || filter(c)) { try { c.res.write(msg); } catch {} }
}

async function notifyTelegram(text) {
  const t = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_CHAT_ID;
  if (!t || !chat) return;
  try {
    await fetch(`https://api.telegram.org/bot${t}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text })
    });
  } catch (e) { console.error('telegram failed', e.message); }
}

module.exports = { sign, verify, parseCookies, rateLimit, normPhone, validPhone, isOpen, STATUS_FLOW, STATUS_AR, addClient, broadcast, notifyTelegram };
