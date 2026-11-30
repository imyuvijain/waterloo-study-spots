// Day picker helpers: the next few days in Toronto time, and how to name them. Pure, no DOM.
// Dates are "YYYY-MM-DD" strings for Toronto calendar days; day arithmetic happens on those strings,
// so daylight-saving changes never shift a day.
import { torontoParts, formatMinutes } from './availability.js';

const WD_SHORT = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const WD_LONG = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const ymd = (dateStr) => dateStr.split('-').map(Number);

/** The calendar day n days after dateStr. */
export function addDays(dateStr, n) {
  const [y, m, d] = ymd(dateStr);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 1 = Mon .. 7 = Sun, like availability.js. */
export function weekdayOf(dateStr) {
  const [y, m, d] = ymd(dateStr);
  return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
}

/** "Wed 2 Dec" */
export function shortDay(dateStr) {
  const [, m, d] = ymd(dateStr);
  return `${WD_SHORT[weekdayOf(dateStr)]} ${d} ${MONTHS[m - 1]}`;
}

/** "Saturday" */
export function weekdayName(dateStr) {
  return WD_LONG[weekdayOf(dateStr)];
}

/** Options for the day picker: today in Toronto and the days after it. */
export function dayOptions(now = new Date(), count = 7) {
  const today = torontoParts(now).dateStr;
  const out = [];
  for (let i = 0; i < count; i++) {
    const value = addDays(today, i);
    const label = i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : shortDay(value);
    out.push({ value, label, weekday: weekdayOf(value) });
  }
  return out;
}

/** How to say the picked moment in a sentence: "now", "at 11:00", "tomorrow at 11:00", "on Wed 2 Dec at 11:00". */
export function whenPhrase({ live, dateStr, minutes, todayStr }) {
  if (live) return 'now';
  const at = `at ${formatMinutes(minutes)}`;
  if (!dateStr || dateStr === todayStr) return at;
  if (dateStr === addDays(todayStr, 1)) return `tomorrow ${at}`;
  return `on ${shortDay(dateStr)} ${at}`;
}
