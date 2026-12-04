'use strict';
// مساعد يقرأ المنيو الحقيقي من قاعدة البيانات (بحث بالكلمات، مش ذكاء اصطناعي خارجي)
const { db, getSettings } = require('./db');
const { isOpen } = require('./lib');

const norm = (s) => String(s || '').toLowerCase()
  .replace(/[\u064B-\u065F\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[^\p{L}\p{N}\s]/gu, ' ');
const has = (q, words) => words.some((w) => q.includes(norm(w)));
const fmt = (i) => `${i.emoji} ${i.name} (${i.price} ج)`;

function answer(message, ctx = {}) {
  const raw = String(message || '').slice(0, 300);
  const q = norm(raw);
  const s = getSettings();
  const items = db.prepare('SELECT i.*, c.name cat FROM items i JOIN categories c ON c.id=i.category_id WHERE i.available=1 ORDER BY c.sort,i.sort').all();
  const cats = db.prepare('SELECT * FROM categories ORDER BY sort').all();

  if (has(q, ['مواعيد', 'ساعات', 'بتفتحوا', 'بتقفلوا', 'مفتوح', 'فاتحين', 'شغالين', 'تفتح', 'تقفل'])) {
    return `مواعيدنا من ${s.open_time} لحد ${s.close_time}. ${isOpen(s) ? 'إحنا فاتحين دلوقتي ✅' : 'إحنا مقفولين دلوقتي، بس تقدر تتصفح المنيو.'}`;
  }
  if (has(q, ['توصيل', 'دليفري', 'مصاريف', 'الشحن'])) {
    const parts = [];
    if (s.delivery_enabled === '1') parts.push(`التوصيل ${s.delivery_fee} ج والحد الأدنى للطلب ${s.min_order} ج`);
    if (s.pickup_enabled === '1') parts.push('الاستلام من المطعم متاح بدون رسوم');
    return parts.join('، ') + '.';
  }
  if (has(q, ['دفع', 'ادفع', 'فيزا', 'كاش', 'كارت', 'انستاباي', 'محفظه', 'فودافون'])) {
    const m = [];
    if (s.cod_enabled === '1') m.push('الدفع عند الاستلام');
    if (s.wallet_enabled === '1' && s.wallet_number) m.push('تحويل (انستا باي / محفظة)');
    if (s.card_enabled === '1') m.push('كارت بنكي أونلاين');
    return m.length ? 'طرق الدفع المتاحة: ' + m.join(' - ') + '.' : 'الدفع عند الاستلام متاح.';
  }
  if (has(q, ['عنوان', 'فين', 'مكان', 'فرع', 'تليفون', 'رقم', 'اتصل'])) {
    return `العنوان: ${s.address}. للتواصل: ${s.phone}.`;
  }
  if (has(q, ['طلبي', 'اوردر', 'الطلب فين', 'تتبع', 'وصل'])) {
    if (!ctx.userId) return 'سجّل دخولك الأول وأنا أقولك حالة آخر طلب.';
    const o = db.prepare('SELECT id,status,total FROM orders WHERE user_id=? ORDER BY id DESC LIMIT 1').get(ctx.userId);
    if (!o) return 'مفيش طلبات على حسابك لسه.';
    const { STATUS_AR } = require('./lib');
    return `آخر طلب رقم #${o.id} بإجمالي ${o.total} ج، حالته: ${STATUS_AR[o.status]}.`;
  }
  if (has(q, ['بيتزا', 'بيتزه']) && !items.some((i) => norm(i.name).includes('بيتزا'))) {
    return 'للأسف مفيش بيتزا في المنيو حالياً. تحب أرشحلك المشويات أو الأطباق الشعبية؟';
  }
  if (has(q, ['ارخص', 'اقل سعر', 'رخيص', 'اقتصادي'])) {
    const cheap = [...items].filter((i) => !norm(i.cat).includes('مشروبات')).sort((a, b) => a.price - b.price).slice(0, 4);
    return 'أرخص الأصناف: ' + cheap.map(fmt).join('، ') + '.';
  }
  if (has(q, ['الاكتر', 'مميز', 'ترشح', 'رشحلي', 'اجمل', 'اشهر', 'بتنصح', 'نصيحه'])) {
    const pop = items.filter((i) => i.popular).slice(0, 5);
    return 'الأكتر طلباً: ' + pop.map(fmt).join('، ') + '. 🔥';
  }
  if (has(q, ['منيو', 'قايمه', 'عندكم ايه', 'فيه ايه', 'اصناف', 'اقسام'])) {
    return 'أقسام المنيو: ' + cats.map((c) => `${c.icon} ${c.name}`).join('، ') + '. اسألني عن أي قسم أو صنف.';
  }
  const cat = cats.find((c) => q.includes(norm(c.name)) || norm(c.name).split(' ').some((w) => w.length > 3 && q.includes(w.replace(/^ال/, ''))));
  if (cat) {
    const list = items.filter((i) => i.category_id === cat.id);
    if (list.length) return `${cat.icon} ${cat.name}: ` + list.map(fmt).join('، ') + '.';
  }
  const toks = q.split(/\s+/).filter((t) => t.length > 2 && !['عايز', 'عندكم', 'كام', 'سعر', 'بكام', 'ايه', 'فيه', 'ده', 'دي'].includes(t));
  const found = items.filter((i) => { const n = norm(i.name + ' ' + i.description); return toks.some((t) => n.includes(t.replace(/^ال/, ''))); }).slice(0, 5);
  if (found.length) {
    if (has(q, ['بكام', 'سعر', 'كام'])) return found.map((i) => `${i.name}: ${i.price} ج`).join(' | ');
    return 'لقيتلك: ' + found.map((i) => `${fmt(i)} - ${i.description}`).join(' | ');
  }
  if (has(q, ['اهلا', 'مرحبا', 'سلام', 'هاي', 'صباح', 'مساء'])) return 'أهلاً بيك في ' + s.name + '! 😊 اسألني عن المنيو أو الأسعار أو التوصيل.';
  return 'مش متأكد فهمت قصدك. اسألني عن صنف أو سعر أو مواعيد أو التوصيل أو الدفع.';
}
module.exports = { answer };
