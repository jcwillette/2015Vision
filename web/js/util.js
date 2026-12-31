// Small helpers shared by the whole app.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const pad = (n) => String(n).padStart(2, '0');

// 24-hour clock, e.g. 09:05
export const hhmm = (ms) => {
  if (ms == null) return '–';
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dayName = (ms) => (ms == null ? '' : DAYS[new Date(ms).getDay()]);
export const shortDate = (ms) => {
  if (ms == null) return '';
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
export const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

// "in 12 min", "in 1 h 05 min", "3 min ago"
export const relTime = (ms, now = Date.now()) => {
  if (ms == null) return '';
  const mins = Math.round((ms - now) / 60000);
  const a = Math.abs(mins);
  const txt = a < 60 ? `${a} min` : `${Math.floor(a / 60)} h ${pad(a % 60)} min`;
  if (mins === 0) return 'now';
  return mins > 0 ? `in ${txt}` : `${txt} ago`;
};

export const num = (v, digits = 1) => (v == null || Number.isNaN(v) ? '–' : Number(v).toFixed(digits));
export const pct = (v) => (v == null || Number.isNaN(v) ? '–' : `${Math.round(v * 100)}%`);

// A value that may be a number or a {mean: number} object (Statbotics has used both).
export const mean = (v) => {
  if (v == null) return null;
  if (typeof v === 'number') return v;
  if (typeof v === 'object' && typeof v.mean === 'number') return v.mean;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

// Read a key without caring about its letter case ("Schedule" or "schedule").
export const pick = (obj, key) => {
  if (!obj) return undefined;
  if (key in obj) return obj[key];
  const k = Object.keys(obj).find((x) => x.toLowerCase() === key.toLowerCase());
  return k ? obj[k] : undefined;
};

// A date-time string with no time zone is read as local time, which is how FIRST reports
// match times (local to the event).
export const parseTime = (v) => {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v; // seconds or milliseconds
  const t = new Date(v).getTime();
  return Number.isFinite(t) ? t : null;
};

export const teamNum = (v) => {
  const n = parseInt(String(v).replace(/^frc/i, ''), 10);
  return Number.isFinite(n) ? n : null;
};

// Standard normal cumulative distribution.
export const phi = (z) => {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
};

export const store = {
  get(key, fallback = null) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked */ }
  },
  del(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
};
