'use strict';

// IDX trading holidays. Data and approach ported from fzn0x/idx (MIT, see THIRD_PARTY_NOTICES.md).
// data/idx-holidays.json rows: [date, name_id, name_en]. Weekend holidays are not listed.
// IDX may add a holiday later: edit the JSON (a year with no rows only closes weekends).

const HOLIDAYS = require('../../data/idx-holidays.json');

const BY_DATE = new Map(HOLIDAYS.map(([date, name, nameEn]) => [date, { name, nameEn: nameEn || null }]));
const WIB_MS = 7 * 3600e3;
const DAY_MS = 86400e3;

// Session (incl. post-closing) is over at 16:15 WIB.
const SESSION_END_SECS = 16 * 3600 + 15 * 60;

const dow = (iso) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const addDays = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

function wibDate(t = new Date()) {
  const ms = t instanceof Date ? t.getTime() : Date.parse(t);
  return new Date(ms + WIB_MS).toISOString().slice(0, 10);
}

function years() {
  return [...new Set(HOLIDAYS.map(([d]) => Number(d.slice(0, 4))))].sort((a, b) => a - b);
}

function isTradingDay(iso) {
  return dow(iso) !== 0 && dow(iso) !== 6 && !BY_DATE.has(iso);
}

function holiday(iso) {
  return BY_DATE.get(iso) || null;
}

function previousTradingDay(iso) {
  let d = addDays(iso, -1);
  while (!isTradingDay(d)) d = addDays(d, -1);
  return d;
}

function nextTradingDay(iso) {
  let d = addDays(iso, 1);
  while (!isTradingDay(d)) d = addDays(d, 1);
  return d;
}

/** Latest trading day whose session has ended by `now` (today from 16:15 WIB, else the one before). */
function latestSession(now = new Date()) {
  const w = new Date(now.getTime() + WIB_MS);
  const today = w.toISOString().slice(0, 10);
  const secs = w.getUTCHours() * 3600 + w.getUTCMinutes() * 60 + w.getUTCSeconds();
  return isTradingDay(today) && secs >= SESSION_END_SECS ? today : previousTradingDay(today);
}

module.exports = { isTradingDay, holiday, previousTradingDay, nextTradingDay, latestSession, wibDate, years, SESSION_END_SECS };
