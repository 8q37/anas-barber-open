export const SERVICES = ['vvip', 'vip', 'hair', 'styling'];
export const SERVICE_PRICES = Object.freeze({vvip:100000,vip:75000,hair:15000,styling:10000});
export function formatServicePrice(service, lang = 'ar') {
  const price = SERVICE_PRICES[service];
  return typeof price === 'number' ? `${new Intl.NumberFormat('en-US').format(price)} ${lang === 'ar' ? 'د.ع.' : 'IQD'}` : '';
}
export const toLatinDigits = value => String(value).replace(/[٠-٩۰-۹]/g, c => String('٠١٢٣٤٥٦٧٨٩'.includes(c) ? '٠١٢٣٤٥٦٧٨٩'.indexOf(c) : '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)));
export const escapeHTML = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function baghdadToday(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {timeZone:'Asia/Baghdad',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const part = key => parts.find(p => p.type === key).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function addDays(iso, days) { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate()+days); return d.toISOString().slice(0,10); }
export function validDate(iso, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10) === iso && iso >= baghdadToday(now) && iso <= addDays(baghdadToday(now),90);
}
const validClock = time => /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
const inOpeningHours = time => validClock(time) && time >= '13:00' && time <= '23:00' && ['00','30'].includes(time.slice(3));
export function validAppointment(date, time, now = new Date()) {
  return validDate(date, now) && inOpeningHours(time) && new Date(`${date}T${time}:00+03:00`) > now;
}
export function normalizePhone(value) {
  let n = toLatinDigits(value).replace(/[\s()\-.]/g,'');
  if (n.startsWith('00')) n = '+'+n.slice(2);
  if (/^07\d{9}$/.test(n)) n = '+964'+n.slice(1);
  if (/^9647\d{9}$/.test(n)) n = '+'+n;
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : '';
}
export function validateStep(step, data, now = new Date()) {
  if (step === 0 && !SERVICES.includes(data.service)) return 'serviceRequired';
  if (step === 1) {
    if (!data.date || !validDate(data.date,now)) return 'dateRequired';
    if (!data.time) return 'timeRequired';
    if (!validClock(data.time) || new Date(`${data.date}T${data.time}:00+03:00`) <= now) return 'invalidDate';
    if (!inOpeningHours(data.time)) return 'hoursRequired';
  }
  if (step === 2) {
    if (!data.name || data.name.trim().length < 2 || data.name.trim().length > 60) return 'nameRequired';
    if (!normalizePhone(data.phone)) return 'phoneRequired';
  }
  return '';
}
export function formatDate(date, lang = 'ar') {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-IQ' : 'en-GB',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Asia/Baghdad'}).format(new Date(`${date}T12:00:00+03:00`));
}
