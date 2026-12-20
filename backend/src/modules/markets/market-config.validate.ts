import { MarketConfig, Weekday } from './market-config.types';

import { CURRENCY_EXPONENTS } from '../../common/currency';

/** The exponent table now lives in `common/currency.ts` (one place for the money helpers and this validator); re-exported for the existing imports. */
export { CURRENCY_EXPONENTS };

const WEEKDAYS: readonly Weekday[] = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function validTimeZone(tz: string): boolean {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** A real calendar date in YYYY-MM-DD shape (2026-02-30 is not one). */
function validDateStr(s: unknown): boolean {
  const m = typeof s === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(s) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** Returns the list of problems; empty = valid. Pure. */
export function validateMarketConfig(c: MarketConfig): string[] {
  const e: string[] = [];
  const cur = c?.currency;
  if (!cur || typeof cur.code !== 'string' || !/^[A-Z]{3}$/.test(cur.code)) e.push('currency.code must be an ISO 4217 code');
  else if (CURRENCY_EXPONENTS[cur.code] === undefined) e.push(`currency.code ${cur.code} is not in the exponent table`);
  else if (cur.exponent !== CURRENCY_EXPONENTS[cur.code]) e.push(`currency.exponent must be ${CURRENCY_EXPONENTS[cur.code]} for ${cur.code}`);
  const t = c?.tax;
  if (!t || typeof t.scheme !== 'string' || !t.scheme) e.push('tax.scheme required');
  if (!t || typeof t.vat_percent !== 'number' || !(t.vat_percent >= 0 && t.vat_percent <= 100)) e.push('tax.vat_percent must be 0..100');
  if (!t || typeof t.inclusive !== 'boolean') e.push('tax.inclusive must be boolean');
  if (typeof c?.timezone !== 'string' || !validTimeZone(c.timezone)) e.push('timezone must be an IANA zone');
  const w = c?.calendar?.weekend;
  if (!Array.isArray(w) || w.length === 0 || w.some((d) => !WEEKDAYS.includes(d))) e.push('calendar.weekend must list weekdays');
  const h = c?.calendar?.holidays;
  if (h !== undefined) {
    if (!Array.isArray(h) || h.some((x) => !x || !validDateStr(x.date) || typeof x.name !== 'string' || !x.name.trim())) e.push('calendar.holidays must list {date: YYYY-MM-DD, name}');
    else if (new Set(h.map((x) => x.date)).size !== h.length) e.push('calendar.holidays must not repeat a date');
  }
  const l = c?.locales;
  if (!l || !Array.isArray(l.enabled) || l.enabled.length === 0 || !l.enabled.includes(l.default)) e.push('locales.default must be one of locales.enabled');
  const p = c?.phone;
  if (!p || !/^\+\d{1,3}$/.test(p.default_dial ?? '')) e.push('phone.default_dial must look like +966');
  else {
    try { new RegExp(p.national_number_pattern); } catch { e.push('phone.national_number_pattern is not a valid regex'); }
    if (typeof p.trunk_prefix !== 'string') e.push('phone.trunk_prefix must be a string');
    if (!Number.isInteger(p.national_length) || p.national_length < 4 || p.national_length > 14) e.push('phone.national_length must be 4..14');
  }
  const en = c?.emergency_numbers;
  if (!/^[0-9+]{2,15}$/.test(en?.ambulance ?? '')) e.push('emergency_numbers.ambulance must be digits');
  if (!/^[0-9+]{2,15}$/.test(en?.police ?? '')) e.push('emergency_numbers.police must be digits');
  if (!/^[0-9+]{2,15}$/.test(en?.fire ?? '')) e.push('emergency_numbers.fire must be digits');
  if (en?.unified !== undefined && !/^[0-9+]{2,15}$/.test(en.unified)) e.push('emergency_numbers.unified must be digits');
  const o = c?.branding?.operated_by;
  if (o !== null && (typeof o !== 'string' || !o.trim())) e.push('branding.operated_by must be null or text');
  // payments is optional (stored rows predate blueprint step 8), but a present section must be whole:
  // a half-written gateway list would silently change which processor a market charges through.
  const pay = (c as MarketConfig | undefined)?.payments;
  if (pay !== undefined) {
    // Offline-only markets (Egypt launch: cash on service first) may list zero gateways,
    // but only when every method is offline — an online method with no gateway would strand checkout.
    const offlineOnly = Array.isArray(pay?.methods) && pay.methods.length > 0 && pay.methods.every((m) => m?.kind === 'offline');
    if (!pay || !Array.isArray(pay.gateways) || (pay.gateways.length === 0 && !offlineOnly) || pay.gateways.some((g) => typeof g !== 'string' || !g.trim())) e.push('payments.gateways must list gateway ids');
    else if (new Set(pay.gateways).size !== pay.gateways.length) e.push('payments.gateways must not repeat a gateway');
    if (!pay || !Array.isArray(pay.methods) || pay.methods.length === 0 || pay.methods.some((m) => !m || typeof m.id !== 'string' || !m.id.trim() || typeof m.kind !== 'string' || !m.kind.trim())) e.push('payments.methods must list {id, kind}');
    if (!pay || typeof pay.settlement_currency !== 'string' || !/^[A-Z]{3}$/.test(pay.settlement_currency) || CURRENCY_EXPONENTS[pay.settlement_currency] === undefined) e.push('payments.settlement_currency must be an ISO 4217 code in the exponent table');
    // v1 has no FX (see PaymentsConfig): settling in another currency than the market's own
    // would silently re-denominate every charge, so it is refused, never converted.
    else if (cur && pay.settlement_currency !== cur.code) e.push('payments.settlement_currency must equal currency.code (no FX in v1)');
    if (pay && Array.isArray(pay.methods) && new Set(pay.methods.map((m) => m?.id)).size !== pay.methods.length) e.push('payments.methods must not repeat a method id');
  }
  return e;
}
