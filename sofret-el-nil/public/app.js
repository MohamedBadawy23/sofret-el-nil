'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { me: null, menu: null, cart: JSON.parse(localStorage.getItem('cart') || '[]'), cat: null, es: null, staffFresh: new Set() };
const STATUS_AR = { new: 'تم استلام الطلب', confirmed: 'تم تأكيد الطلب', preparing: 'جاري التحضير', ready: 'جاهز للاستلام', out_for_delivery: 'في الطريق إليك', delivered: 'تم التسليم', cancelled: 'ملغي' };
const FLOW = { delivery: ['new', 'confirmed', 'preparing', 'out_for_delivery', 'delivered'], pickup: ['new', 'confirmed', 'preparing', 'ready', 'delivered'] };
const PAY_AR = { cod: 'الدفع عند الاستلام', wallet: 'تحويل (انستا باي / محفظة)', card: 'كارت بنكي' };
const PSTAT = { unpaid: 'غير مدفوع', paid: 'مدفوع', failed: 'فشل الدفع' };

async function api(path, opts = {}) {
  const r = await fetch('/api' + path, { method: opts.method || 'GET', headers: opts.body ? { 'content-type': 'application/json' } : {}, body: opts.body ? JSON.stringify(opts.body) : undefined, credentials: 'same-origin' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'حصل خطأ');
  return j;
}
function toast(msg, err) { const d = document.createElement('div'); d.className = 'toast' + (err ? ' err' : ''); d.textContent = msg; $('#toasts').appendChild(d); setTimeout(() => d.remove(), 4000); }
function beep() { try { const a = new (window.AudioContext || window.webkitAudioContext)(); const o = a.createOscillator(); const g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = .15; o.start(); o.stop(a.currentTime + .25); } catch {} }
const money = (n) => `${Number(n).toLocaleString('ar-EG')} ج`;
const fdate = (s) => new Date(s.replace(' ', 'T') + 'Z').toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' });
const saveCart = () => { localStorage.setItem('cart', JSON.stringify(S.cart)); renderTop(); };
const cartCount = () => S.cart.reduce((a, c) => a + c.qty, 0);
const cartSub = () => S.cart.reduce((a, c) => a + c.qty * c.price, 0);
const isStaff = () => S.me && ['staff', 'admin'].includes(S.me.role);

function renderTop() {
  const m = S.me;
  $('#top').innerHTML = `<a class="logo" href="#/"><span>🍽️</span>${esc(S.menu?.settings.name || 'سفرة النيل')}</a>
  <nav class="nav">
    <a href="#/">المنيو</a>
    ${m ? '<a href="#/orders">طلباتي</a>' : ''}
    ${isStaff() ? '<a href="#/staff">الطلبات الواردة</a>' : ''}
    ${m?.role === 'admin' ? '<a href="#/admin">لوحة التحكم</a>' : ''}
    ${m ? `<button data-a="logout">خروج (${esc(m.name.split(' ')[0])})</button>` : '<a href="#/login">دخول</a>'}
    <button class="cartbtn" data-a="cart">🛒 السلة<span class="badge">${cartCount()}</span></button>
  </nav>`;
  $('#foot').innerHTML = `<a href="#/privacy">سياسة الخصوصية</a><a href="#/terms">الشروط والأحكام</a><div>© ${esc(S.menu?.settings.name || '')} - ${esc(S.menu?.settings.phone || '')}</div>`;
}

// ---------- views ----------
function viewMenu() {
  const { settings: s, categories, items } = S.menu;
  const cat = S.cat;
  const list = items.filter((i) => !cat || i.category_id === cat);
  $('#app').innerHTML = `
  <section class="hero"><div class="deco">🍽️</div><h1>${esc(s.name)}</h1><p>أشهى المشويات والأطباق المصرية، توصيل لحد باب البيت</p>
    <span class="pill ${s.open ? 'open' : 'closed'}">${s.open ? 'مفتوح الآن' : 'مقفول الآن'}</span>
    <span style="margin-inline-start:10px;font-size:14px">${esc(s.open_time)} - ${esc(s.close_time)}</span></section>
  ${s.open ? '' : '<div class="alert">المطعم مقفول دلوقتي. تقدر تتصفح المنيو وتطلب وقت ما نفتح.</div>'}
  <div class="tabs"><button class="tab ${!cat ? 'on' : ''}" data-a="cat" data-id="0">الكل</button>
  ${categories.map((c) => `<button class="tab ${cat === c.id ? 'on' : ''}" data-a="cat" data-id="${c.id}">${esc(c.icon)} ${esc(c.name)}</button>`).join('')}</div>
  <div class="grid">${list.map((i, n) => `<article class="card dish" style="animation-delay:${Math.min(n, 12) * 40}ms">
    <div class="em">${esc(i.emoji)}</div><div class="row"><h3>${esc(i.name)}</h3>${i.popular ? '<span class="hot">🔥 الأكثر طلباً</span>' : ''}</div>
    <p>${esc(i.description)}</p><div class="row"><span class="price">${money(i.price)}</span><button class="btn sm" data-a="add" data-id="${i.id}">+ أضف</button></div></article>`).join('') || '<p>مفيش أصناف في القسم ده.</p>'}</div>`;
}

function cartLines() {
  return S.cart.map((c) => `<div class="line"><div>${esc(c.name)}<br><small>${money(c.price)}</small></div>
  <div class="qty"><button data-a="dec" data-id="${c.id}" aria-label="أنقص">−</button><b>${c.qty}</b><button data-a="inc" data-id="${c.id}" aria-label="زوّد">+</button></div></div>`).join('');
}
function openCart() {
  const d = document.createElement('div'); d.className = 'drawer'; d.id = 'drawer';
  d.innerHTML = `<div><h2>سلتك 🛒</h2><div id="cart-body"></div></div>`;
  d.addEventListener('click', (e) => { if (e.target === d) d.remove(); });
  document.body.appendChild(d); fillCart();
}
function fillCart() {
  const b = $('#cart-body'); if (!b) return;
  b.innerHTML = S.cart.length ? `${cartLines()}<div class="line"><span>المجموع</span><span class="total">${money(cartSub())}</span></div>
    <p><small>رسوم التوصيل بتتحسب في الخطوة اللي جاية.</small></p>
    <button class="btn gold" style="width:100%" data-a="checkout">إتمام الطلب</button>
    <button class="btn ghost" style="width:100%;margin-top:8px" data-a="closecart">كمّل تسوق</button>` : '<p>السلة فاضية.</p><button class="btn" data-a="closecart">تصفح المنيو</button>';
}

function viewCheckout() {
  if (!S.cart.length) return (location.hash = '#/');
  if (!S.me) { sessionStorage.setItem('after', '#/checkout'); toast('سجّل دخولك الأول عشان تكمل الطلب'); return (location.hash = '#/login'); }
  const s = S.menu.settings;
  const types = []; if (s.delivery_enabled) types.push(['delivery', 'توصيل']); if (s.pickup_enabled) types.push(['pickup', 'استلام من المطعم']);
  const pays = []; if (s.cod_enabled) pays.push(['cod', PAY_AR.cod]); if (s.wallet_enabled) pays.push(['wallet', PAY_AR.wallet]); if (s.card_enabled) pays.push(['card', PAY_AR.card]);
  $('#app').innerHTML = `<h2>إتمام الطلب</h2><div class="cols"><form class="card" id="co">
  <label>نوع الطلب</label><select name="type" id="co-type">${types.map((t) => `<option value="${t[0]}">${t[1]}</option>`).join('')}</select>
  <div id="addr-box"><label>العنوان بالتفصيل</label><textarea name="address" rows="2" maxlength="300" placeholder="الشارع، رقم العمارة، الدور، علامة مميزة"></textarea></div>
  <label>رقم الموبايل</label><input name="phone" value="${esc(S.me.phone)}" inputmode="tel">
  <label>ملاحظات (اختياري)</label><input name="notes" maxlength="300">
  <label>طريقة الدفع</label><select name="payment_method" id="co-pay">${pays.map((t) => `<option value="${t[0]}">${t[1]}</option>`).join('')}</select>
  <div id="wallet-box" class="hidden"><div class="alert info">${esc(s.wallet_instructions)}<br><b>الرقم: ${esc(s.wallet_number)}</b></div><label>رقم عملية التحويل</label><input name="payment_ref" maxlength="60"></div>
  <div class="err" id="co-err"></div><button class="btn gold" style="width:100%;margin-top:10px">تأكيد الطلب</button></form>
  <aside class="card"><h3>ملخص الطلب</h3>${S.cart.map((c) => `<div class="line"><span>${c.qty}× ${esc(c.name)}</span><span>${money(c.qty * c.price)}</span></div>`).join('')}
  <div class="line"><span>المجموع</span><span>${money(cartSub())}</span></div><div class="line"><span>التوصيل</span><span id="co-fee"></span></div>
  <div class="line"><b>الإجمالي</b><span class="total" id="co-total"></span></div>${s.open ? '' : '<div class="alert">المطعم مقفول حالياً، الطلب مش هيتقبل.</div>'}</aside></div>`;
  const upd = () => { const t = $('#co-type').value, p = $('#co-pay').value; const fee = t === 'delivery' ? s.delivery_fee : 0;
    $('#addr-box').classList.toggle('hidden', t !== 'delivery'); $('#wallet-box').classList.toggle('hidden', p !== 'wallet');
    $('#co-fee').textContent = money(fee); $('#co-total').textContent = money(cartSub() + fee); };
  $('#co-type').onchange = upd; $('#co-pay').onchange = upd; upd();
  $('#co').onsubmit = async (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); const btn = e.target.querySelector('button'); btn.disabled = true;
    try {
      const r = await api('/orders', { method: 'POST', body: { ...f, items: S.cart.map((c) => ({ id: c.id, qty: c.qty })) } });
      S.cart = []; saveCart();
      if (r.payment_url) { location.href = r.payment_url; return; }
      toast('تم استلام طلبك ✅'); location.hash = '#/order/' + r.order.id;
    } catch (er) { $('#co-err').textContent = er.message; btn.disabled = false; }
  };
}

function authView(mode) {
  const reg = mode === 'register';
  $('#app').innerHTML = `<form class="card form" id="af"><h2>${reg ? 'إنشاء حساب' : 'تسجيل الدخول'}</h2>
  ${reg ? '<label>الاسم</label><input name="name" required maxlength="60" autocomplete="name">' : ''}
  <label>رقم الموبايل</label><input name="phone" required inputmode="tel" autocomplete="username" placeholder="01xxxxxxxxx">
  <label>كلمة المرور</label><input name="password" type="password" required minlength="${reg ? 8 : 1}" autocomplete="${reg ? 'new-password' : 'current-password'}">
  <div class="err" id="af-err"></div><button class="btn" style="width:100%">${reg ? 'إنشاء الحساب' : 'دخول'}</button>
  <p style="text-align:center">${reg ? 'عندك حساب؟ <a href="#/login">سجّل دخول</a>' : 'مفيش حساب؟ <a href="#/register">أنشئ حساب</a>'}</p>
  ${reg ? '<small>بإنشاء الحساب انت موافق على <a href="#/terms">الشروط</a> و<a href="#/privacy">سياسة الخصوصية</a>.</small>' : ''}</form>`;
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    try { const r = await api(reg ? '/auth/register' : '/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) });
      S.me = r.user; connectStream(); renderTop(); const a = sessionStorage.getItem('after'); sessionStorage.removeItem('after');
      location.hash = a || (r.user.role === 'admin' ? '#/admin' : r.user.role === 'staff' ? '#/staff' : '#/'); }
    catch (er) { $('#af-err').textContent = er.message; }
  };
}

function tracker(o) {
  if (o.status === 'cancelled') return '<div class="alert">تم إلغاء الطلب.</div>';
  const flow = FLOW[o.type], idx = flow.indexOf(o.status);
  return `<div class="steps">${flow.map((s, i) => `<div class="step ${i < idx || o.status === 'delivered' ? 'done' : i === idx ? 'now' : ''}"><i>${i < idx || o.status === 'delivered' ? '✓' : i + 1}</i>${STATUS_AR[s]}</div>`).join('')}</div>`;
}
function orderCard(o, full) {
  return `<div class="card" style="margin-bottom:12px"><div class="line"><b>طلب #${o.id}</b><span class="st ${o.status}">${STATUS_AR[o.status]}</span></div>
  ${full ? tracker(o) : ''}<div>${o.items.map((i) => `<div class="line"><span>${i.qty}× ${esc(i.name)}</span><span>${money(i.qty * i.price)}</span></div>`).join('')}</div>
  <div class="line"><span>التوصيل</span><span>${money(o.delivery_fee)}</span></div><div class="line"><b>الإجمالي</b><b>${money(o.total)}</b></div>
  <small>${o.type === 'delivery' ? 'توصيل إلى: ' + esc(o.address) : 'استلام من المطعم'} | ${PAY_AR[o.payment_method]} (${PSTAT[o.payment_status]}) | ${fdate(o.created_at)}</small>
  ${o.status === 'new' ? `<div style="margin-top:8px"><button class="btn red sm" data-a="cancel" data-id="${o.id}">إلغاء الطلب</button></div>` : ''}
  ${o.payment_method === 'wallet' && o.payment_status !== 'paid' && o.status !== 'cancelled' ? '<div class="alert info">هنراجع التحويل ونأكد الدفع.</div>' : ''}</div>`;
}
async function viewOrders() {
  if (!S.me) { location.hash = '#/login'; return; }
  const r = await api('/orders/mine');
  $('#app').innerHTML = `<h2>طلباتي</h2>${r.orders.map((o) => `<a href="#/order/${o.id}" style="text-decoration:none;color:inherit;display:block">${orderCard(o, false)}</a>`).join('') || '<p>لسه مطلبتش حاجة.</p>'}`;
}
async function viewOrder(id) {
  if (!S.me) { location.hash = '#/login'; return; }
  const r = await api('/orders/' + id);
  $('#app').innerHTML = `<h2>تتبع الطلب</h2>${orderCard(r.order, true)}<a class="btn ghost" href="#/orders">كل طلباتي</a>`;
}

// ---------- staff ----------
async function viewStaff() {
  if (!isStaff()) { location.hash = '#/login'; return; }
  const r = await api('/staff/orders?status=active');
  const next = (o) => { const f = FLOW[o.type]; return f[f.indexOf(o.status) + 1]; };
  $('#app').innerHTML = `<h2>الطلبات الواردة <small>(${r.orders.length} نشط)</small></h2><p><small>الصفحة بتتحدث تلقائياً وبتصدر تنبيه عند وصول طلب جديد.</small></p>
  <div class="board">${r.orders.map((o) => `<div class="card ${S.staffFresh.has(o.id) ? 'fresh' : ''}"><div class="line"><b>#${o.id} - ${esc(o.customer_name)}</b><span class="st ${o.status}">${STATUS_AR[o.status]}</span></div>
  ${o.items.map((i) => `<div>${i.qty}× ${esc(i.name)}</div>`).join('')}
  <div class="line"><b>${money(o.total)}</b><small>${PAY_AR[o.payment_method]} - ${PSTAT[o.payment_status]}</small></div>
  <small>${o.type === 'delivery' ? '📍 ' + esc(o.address) : '🏪 استلام'}<br>📞 <a href="tel:${esc(o.phone)}">${esc(o.phone)}</a>${o.notes ? '<br>📝 ' + esc(o.notes) : ''}${o.payment_method === 'wallet' ? '<br>🔖 عملية: ' + esc(o.payment_ref) : ''}</small>
  <div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">
  ${next(o) ? `<button class="btn sm" data-a="adv" data-id="${o.id}" data-s="${next(o)}">${STATUS_AR[next(o)]} ←</button>` : ''}
  ${o.payment_status !== 'paid' ? `<button class="btn ghost sm" data-a="paid" data-id="${o.id}">تأكيد الدفع</button>` : ''}
  <button class="btn red sm" data-a="cancelstaff" data-id="${o.id}">إلغاء</button></div></div>`).join('') || '<p>مفيش طلبات نشطة.</p>'}</div>`;
  S.staffFresh.clear();
}

// ---------- admin ----------
let adminTab = 'stats';
async function viewAdmin() {
  if (S.me?.role !== 'admin') { location.hash = '#/login'; return; }
  const tabs = [['stats', 'الإحصائيات'], ['menu', 'المنيو والأسعار'], ['settings', 'الإعدادات'], ['users', 'المستخدمين']];
  $('#app').innerHTML = `<h2>لوحة التحكم</h2><div class="tabs" style="position:static">${tabs.map((t) => `<button class="tab ${adminTab === t[0] ? 'on' : ''}" data-a="atab" data-id="${t[0]}">${t[1]}</button>`).join('')}</div><div id="ad"></div>`;
  const el = $('#ad');
  if (adminTab === 'stats') {
    const r = await api('/admin/stats'); const max = Math.max(1, ...r.week.map((d) => d.revenue));
    el.innerHTML = `<div class="stat"><div class="card">طلبات اليوم<b>${r.today.n}</b></div><div class="card">إيراد اليوم<b>${money(r.today.revenue)}</b></div><div class="card">طلبات نشطة<b>${r.open}</b></div><div class="card">العملاء<b>${r.customers}</b></div></div>
    <div class="card"><h3>إيراد آخر 7 أيام</h3><div class="bars" style="margin-bottom:24px">${r.week.map((d) => `<div style="height:${Math.max(3, d.revenue / max * 100)}%" title="${money(d.revenue)}"><span>${d.d.slice(5)}</span></div>`).join('') || '<small>لسه مفيش بيانات</small>'}</div></div>
    <div class="card" style="margin-top:12px"><h3>الأكثر مبيعاً</h3><table><tr><th>الصنف</th><th>الكمية</th><th>الإيراد</th></tr>${r.top.map((t) => `<tr><td>${esc(t.name)}</td><td>${t.qty}</td><td>${money(t.revenue)}</td></tr>`).join('')}</table></div>`;
  } else if (adminTab === 'menu') {
    const r = await api('/admin/menu');
    const catOpts = (sel) => r.categories.map((c) => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
    el.innerHTML = `<div class="card"><h3>إضافة صنف</h3><form id="ni" class="two"><div><label>الاسم</label><input name="name" required maxlength="80"></div><div><label>القسم</label><select name="category_id">${catOpts()}</select></div>
    <div><label>السعر (ج)</label><input name="price" type="number" min="0" step="1" required></div><div><label>رمز (إيموجي)</label><input name="emoji" maxlength="8" value="🍽️"></div>
    <div style="grid-column:1/-1"><label>الوصف</label><input name="description" maxlength="300"></div><div><button class="btn">إضافة</button></div></form>
    <form id="nc" style="margin-top:12px;display:flex;gap:8px"><input name="name" placeholder="قسم جديد" required style="flex:2"><input name="icon" placeholder="🍽️" style="flex:1"><button class="btn ghost">+ قسم</button></form></div>
    <div style="overflow:auto;margin-top:12px"><table><tr><th>الصنف</th><th>القسم</th><th>السعر</th><th>متاح</th><th>مميز</th><th></th></tr>${r.items.map((i) => `<tr data-row="${i.id}">
    <td><input data-f="name" value="${esc(i.name)}"><input data-f="description" value="${esc(i.description)}" style="margin-top:4px;font-size:12px"></td>
    <td><select data-f="category_id">${catOpts(i.category_id)}</select></td><td><input data-f="price" type="number" min="0" value="${i.price}" style="width:80px"><input data-f="emoji" value="${esc(i.emoji)}" style="width:60px;margin-top:4px"></td>
    <td><input type="checkbox" data-f="available" ${i.available ? 'checked' : ''}></td><td><input type="checkbox" data-f="popular" ${i.popular ? 'checked' : ''}></td>
    <td><button class="btn sm" data-a="saveitem" data-id="${i.id}">حفظ</button> <button class="btn red sm" data-a="delitem" data-id="${i.id}">حذف</button></td></tr>`).join('')}</table></div>
    <p><small>الأقسام: ${r.categories.map((c) => `${esc(c.icon)} ${esc(c.name)} <a href="#" data-a="delcat" data-id="${c.id}">(حذف)</a>`).join(' - ')}</small></p>`;
    $('#ni').onsubmit = async (e) => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)); try { await api('/admin/items', { method: 'POST', body: { ...f, available: true } }); toast('تمت الإضافة'); await refreshMenu(); viewAdmin(); } catch (er) { toast(er.message, 1); } };
    $('#nc').onsubmit = async (e) => { e.preventDefault(); try { await api('/admin/categories', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); await refreshMenu(); viewAdmin(); } catch (er) { toast(er.message, 1); } };
  } else if (adminTab === 'settings') {
    const r = await api('/admin/settings'); const s = r.settings;
    const chk = (k, l) => `<label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="${k}" ${s[k] === '1' ? 'checked' : ''} style="width:auto">${l}</label>`;
    el.innerHTML = `<form class="card" id="sf"><div class="two"><div><label>اسم المطعم</label><input name="name" value="${esc(s.name)}"></div><div><label>تليفون المطعم</label><input name="phone" value="${esc(s.phone)}"></div>
    <div><label>بيفتح</label><input name="open_time" type="time" value="${esc(s.open_time)}"></div><div><label>بيقفل</label><input name="close_time" type="time" value="${esc(s.close_time)}"></div>
    <div><label>رسوم التوصيل (ج)</label><input name="delivery_fee" type="number" min="0" value="${esc(s.delivery_fee)}"></div><div><label>الحد الأدنى للطلب (ج)</label><input name="min_order" type="number" min="0" value="${esc(s.min_order)}"></div></div>
    <label>العنوان</label><input name="address" value="${esc(s.address)}">
    ${chk('force_closed', 'قفل الاستقبال مؤقتاً (بغض النظر عن المواعيد)')}${chk('delivery_enabled', 'التوصيل')}${chk('pickup_enabled', 'الاستلام من المطعم')}
    <h3>الدفع</h3>${chk('cod_enabled', 'الدفع عند الاستلام')}${chk('wallet_enabled', 'تحويل (انستا باي / محفظة): بيظهر لما تكتب الرقم')}
    <label>رقم التحويل (انستا باي / محفظة)</label><input name="wallet_number" value="${esc(s.wallet_number)}"><label>تعليمات التحويل</label><input name="wallet_instructions" value="${esc(s.wallet_instructions)}">
    ${chk('card_enabled', 'الدفع بالكارت (Paymob)')}<div class="alert ${r.paymob_configured ? 'info' : ''}">${r.paymob_configured ? 'مفاتيح Paymob متسجلة على السيرفر.' : 'الدفع بالكارت مش هيشتغل إلا بعد ما تضيف مفاتيح Paymob في إعدادات Render (شوف الدليل).'}</div>
    <div class="alert ${r.telegram_configured ? 'info' : ''}">${r.telegram_configured ? 'إشعارات تيليجرام شغالة.' : 'إشعارات تيليجرام غير مفعلة (اختياري، شوف الدليل). التنبيه جوه صفحة الطلبات الواردة شغال دايماً.'}</div>
    <button class="btn gold">حفظ الإعدادات</button></form>`;
    $('#sf').onsubmit = async (e) => { e.preventDefault(); const fd = new FormData(e.target); const body = {};
      for (const k of ['force_closed', 'delivery_enabled', 'pickup_enabled', 'cod_enabled', 'wallet_enabled', 'card_enabled']) body[k] = fd.has(k);
      for (const [k, v] of fd.entries()) if (!(k in body)) body[k] = v;
      try { await api('/admin/settings', { method: 'PUT', body }); toast('تم الحفظ ✅'); await refreshMenu(); } catch (er) { toast(er.message, 1); } };
  } else {
    const r = await api('/admin/users');
    el.innerHTML = `<div class="card"><h3>إضافة موظف / مدير</h3><form id="nu" class="two"><div><label>الاسم</label><input name="name" required></div><div><label>الموبايل</label><input name="phone" required></div>
    <div><label>كلمة المرور (8+)</label><input name="password" type="password" minlength="8" required></div><div><label>الدور</label><select name="role"><option value="staff">موظف</option><option value="admin">مدير</option></select></div><div><button class="btn">إضافة</button></div></form></div>
    <div style="overflow:auto;margin-top:12px"><table><tr><th>الاسم</th><th>الموبايل</th><th>الدور</th><th>فعّال</th></tr>${r.users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.phone)}</td>
    <td>${u.id === S.me.id ? 'أنت (مدير)' : `<select data-a="role" data-id="${u.id}">${['customer', 'staff', 'admin'].map((x) => `<option value="${x}" ${u.role === x ? 'selected' : ''}>${{ customer: 'عميل', staff: 'موظف', admin: 'مدير' }[x]}</option>`).join('')}</select>`}</td>
    <td>${u.id === S.me.id ? '' : `<input type="checkbox" data-a="active" data-id="${u.id}" ${u.active ? 'checked' : ''}>`}</td></tr>`).join('')}</table></div>`;
    $('#nu').onsubmit = async (e) => { e.preventDefault(); try { await api('/admin/users', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('تمت الإضافة'); viewAdmin(); } catch (er) { toast(er.message, 1); } };
  }
}

const LEGAL = {
  privacy: ['سياسة الخصوصية', `<p>بنجمع الحد الأدنى من البيانات اللازمة لتنفيذ طلبك: الاسم، رقم الموبايل، عنوان التوصيل، وتفاصيل الطلب.</p><h2>إزاي بنستخدم بياناتك</h2><p>لتجهيز الطلب وتوصيله، وللتواصل معاك بخصوصه، ولتحسين الخدمة. مش بنبيع بياناتك لأي طرف.</p><h2>الدفع</h2><p>بيانات الكروت بتتعالج عند مزود الدفع (Paymob) ومش بتتخزن عندنا. بنخزن بس حالة الدفع ومرجع العملية.</p><h2>الأمان</h2><p>كلمات المرور بتتخزن مشفرة ومش بنقدر نشوفها.</p><h2>حقوقك</h2><p>تقدر تطلب تعديل أو حذف بياناتك بالتواصل مع المطعم.</p><p><small>نص إرشادي: يُراجع مع محامٍ ويُعدّل ببيانات المطعم الفعلية قبل الإطلاق التجاري.</small></p>`],
  terms: ['الشروط والأحكام', `<h2>الطلبات</h2><p>الطلب بيتأكد بعد مراجعة المطعم له. الأسعار بالجنيه المصري وقد تتغير بدون إشعار مسبق، والسعر المعتمد هو وقت إتمام الطلب.</p><h2>الإلغاء</h2><p>تقدر تلغي الطلب من الموقع طالما لسه "تم استلام الطلب". بعد التأكيد تواصل مع المطعم.</p><h2>التوصيل</h2><p>مواعيد التوصيل تقديرية وبتتأثر بالزحمة.</p><h2>الدفع</h2><p>الدفع عند الاستلام أو بالتحويل أو بالكارت حسب المتاح. في حالة التحويل بيتأكد الدفع بعد مراجعة المطعم.</p><p><small>نص إرشادي: يُراجع مع محامٍ ويُعدّل قبل الإطلاق التجاري.</small></p>`]
};
function viewLegal(k) { $('#app').innerHTML = `<article class="legal"><h1>${LEGAL[k][0]}</h1>${LEGAL[k][1]}</article>`; }

// ---------- router ----------
async function refreshMenu() { S.menu = await api('/menu'); renderTop(); }
async function route() {
  const h = location.hash || '#/'; const el = $('#drawer'); if (el) el.remove();
  try {
    if (h === '#/' || h === '') viewMenu();
    else if (h === '#/checkout') viewCheckout();
    else if (h === '#/login') authView('login');
    else if (h === '#/register') authView('register');
    else if (h === '#/orders') await viewOrders();
    else if (h.startsWith('#/order/')) await viewOrder(h.split('/')[2]);
    else if (h === '#/staff') await viewStaff();
    else if (h === '#/admin') await viewAdmin();
    else if (h === '#/privacy') viewLegal('privacy');
    else if (h === '#/terms') viewLegal('terms');
    else viewMenu();
  } catch (e) { $('#app').innerHTML = `<div class="alert">${esc(e.message)}</div>`; }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

function connectStream() {
  if (S.es) S.es.close(); if (!S.me) return;
  S.es = new EventSource('/api/orders/stream');
  S.es.addEventListener('order', (e) => { const d = JSON.parse(e.data); toast(`طلب #${d.id}: ${STATUS_AR[d.status]}`); const h = location.hash; if (h.startsWith('#/order') || h === '#/staff') route(); });
  S.es.addEventListener('staff-order', (e) => { const d = JSON.parse(e.data); if (d.status === 'new') { S.staffFresh.add(d.id); beep(); toast(`🔔 طلب جديد #${d.id} - ${money(d.total)}`); } if (location.hash === '#/staff') route(); });
}

// ---------- events ----------
const actions = {
  logout: async () => { await api('/auth/logout', { method: 'POST', body: {} }); S.me = null; if (S.es) S.es.close(); renderTop(); location.hash = '#/'; },
  cart: () => openCart(), closecart: () => $('#drawer')?.remove(),
  cat: (d) => { S.cat = +d.id || null; viewMenu(); },
  add: (d) => { const it = S.menu.items.find((i) => i.id === +d.id); const c = S.cart.find((x) => x.id === it.id); if (c) c.qty++; else S.cart.push({ id: it.id, name: it.name, price: it.price, qty: 1 }); saveCart(); toast(`تمت إضافة ${it.name}`); $('.cartbtn').classList.add('bump'); setTimeout(() => $('.cartbtn')?.classList.remove('bump'), 450); },
  inc: (d) => { S.cart.find((x) => x.id === +d.id).qty++; saveCart(); fillCart(); },
  dec: (d) => { const c = S.cart.find((x) => x.id === +d.id); c.qty--; if (c.qty <= 0) S.cart = S.cart.filter((x) => x !== c); saveCart(); fillCart(); },
  checkout: () => { $('#drawer')?.remove(); location.hash = '#/checkout'; },
  cancel: async (d, ev) => { ev.preventDefault(); if (!confirm('تأكيد إلغاء الطلب؟')) return; try { await api(`/orders/${d.id}/cancel`, { method: 'POST', body: {} }); route(); } catch (e) { toast(e.message, 1); } },
  adv: async (d) => { try { await api('/staff/orders/' + d.id, { method: 'PATCH', body: { status: d.s } }); } catch (e) { toast(e.message, 1); } },
  paid: async (d) => { try { await api('/staff/orders/' + d.id, { method: 'PATCH', body: { payment_status: 'paid' } }); } catch (e) { toast(e.message, 1); } },
  cancelstaff: async (d) => { if (!confirm('إلغاء الطلب؟')) return; try { await api('/staff/orders/' + d.id, { method: 'PATCH', body: { status: 'cancelled' } }); } catch (e) { toast(e.message, 1); } },
  atab: (d) => { adminTab = d.id; viewAdmin(); },
  saveitem: async (d) => { const row = document.querySelector(`[data-row="${d.id}"]`); const body = {}; row.querySelectorAll('[data-f]').forEach((i) => { body[i.dataset.f] = i.type === 'checkbox' ? i.checked : i.value; });
    try { await api('/admin/items/' + d.id, { method: 'PUT', body }); toast('تم الحفظ ✅'); await refreshMenu(); } catch (e) { toast(e.message, 1); } },
  delitem: async (d) => { if (!confirm('حذف الصنف؟')) return; await api('/admin/items/' + d.id, { method: 'DELETE' }); await refreshMenu(); viewAdmin(); },
  delcat: async (d, ev) => { ev.preventDefault(); if (!confirm('حذف القسم وكل أصنافه؟')) return; await api('/admin/categories/' + d.id, { method: 'DELETE' }); await refreshMenu(); viewAdmin(); }
};
document.addEventListener('click', (e) => { const t = e.target.closest('[data-a]'); if (!t || t.tagName === 'SELECT' || t.type === 'checkbox') return; const f = actions[t.dataset.a]; if (f) f(t.dataset, e); });
document.addEventListener('change', async (e) => { const t = e.target; if (t.dataset.a === 'role') { try { await api('/admin/users/' + t.dataset.id, { method: 'PATCH', body: { role: t.value } }); toast('تم'); } catch (er) { toast(er.message, 1); } }
  if (t.dataset.a === 'active') { try { await api('/admin/users/' + t.dataset.id, { method: 'PATCH', body: { active: t.checked } }); toast('تم'); } catch (er) { toast(er.message, 1); } } });

// ---------- assistant ----------
function say(t, who) { const d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = t; $('#chat-log').appendChild(d); $('#chat-log').scrollTop = 1e6; }
$('#chat-fab').onclick = () => { $('#chat').classList.toggle('hidden'); if (!$('#chat-log').children.length) { say('أهلاً بيك! 👋 اسألني عن المنيو والأسعار والتوصيل والدفع.', 'b'); } };
$('#chat-x').onclick = () => $('#chat').classList.add('hidden');
$('#chat-chips').innerHTML = ['إيه الأكتر طلباً؟', 'مواعيدكم؟', 'مصاريف التوصيل', 'طرق الدفع'].map((t) => `<button type="button">${t}</button>`).join('');
$('#chat-chips').onclick = (e) => { if (e.target.tagName === 'BUTTON') ask(e.target.textContent); };
$('#chat-form').onsubmit = (e) => { e.preventDefault(); const v = $('#chat-in').value.trim(); if (v) ask(v); $('#chat-in').value = ''; };
async function ask(t) { say(t, 'u'); try { say((await api('/assistant', { method: 'POST', body: { message: t } })).reply, 'b'); } catch (e) { say(e.message, 'b'); } }

(async function init() {
  try { const [m, me] = await Promise.all([api('/menu'), api('/me')]); S.menu = m; S.me = me.user; } catch (e) { $('#app').innerHTML = '<div class="alert">تعذر تحميل الموقع، حاول تاني.</div>'; return; }
  document.title = `${S.menu.settings.name} | اطلب أونلاين`;
  renderTop(); connectStream(); route();
})();
