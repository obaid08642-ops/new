import { MarketConfig, MarketInfo, OperatorInfo } from './market-config.types';

/**
 * Market #1: Saudi Arabia, expressed as data. Every value is what the code hard-wires today;
 * `sa-market.golden.spec.ts` compares each against the live constant so the two cannot drift.
 */
export const SA_MARKET_ID = 'SA';

export const SA_OPERATOR: OperatorInfo = { id: 'op-sa-default', legal_name: null, tax_registration: null };

export const SA_MARKET: MarketInfo = { id: SA_MARKET_ID, country: 'SA', operator_id: SA_OPERATOR.id, status: 'live' };

export const SA_CONFIG_V1: MarketConfig = {
  currency: { code: 'SAR', exponent: 2 },
  tax: { scheme: 'ksa-vat', vat_percent: 15, inclusive: false },
  timezone: 'Asia/Riyadh',
  calendar: {
    weekend: ['friday', 'saturday'],
    /**
     * The four official holidays (Labor Law art. 112, as HRSD publishes them) as dated instances:
     * Founding Day 22 Feb, National Day 23 Sep, Eid al-Fitr four days from the day after 29 Ramadan,
     * Eid al-Adha four days from Arafah Day (9 Dhu al-Hijjah) — the feast dates below are the Umm
     * al-Qura calendar's for 1447/1448. HRSD's announcement governs if a sighting shifts a feast by
     * a day: republish the config to correct it, and extend the list before each new year begins.
     */
    holidays: [
      { date: '2026-02-22', name: 'founding_day' },
      { date: '2026-03-19', name: 'eid_al_fitr' },
      { date: '2026-03-20', name: 'eid_al_fitr' },
      { date: '2026-03-21', name: 'eid_al_fitr' },
      { date: '2026-03-22', name: 'eid_al_fitr' },
      { date: '2026-05-26', name: 'eid_al_adha' },
      { date: '2026-05-27', name: 'eid_al_adha' },
      { date: '2026-05-28', name: 'eid_al_adha' },
      { date: '2026-05-29', name: 'eid_al_adha' },
      { date: '2026-09-23', name: 'national_day' },
      { date: '2027-02-22', name: 'founding_day' },
      { date: '2027-03-09', name: 'eid_al_fitr' },
      { date: '2027-03-10', name: 'eid_al_fitr' },
      { date: '2027-03-11', name: 'eid_al_fitr' },
      { date: '2027-03-12', name: 'eid_al_fitr' },
      { date: '2027-05-15', name: 'eid_al_adha' },
      { date: '2027-05-16', name: 'eid_al_adha' },
      { date: '2027-05-17', name: 'eid_al_adha' },
      { date: '2027-05-18', name: 'eid_al_adha' },
      { date: '2027-09-23', name: 'national_day' },
    ],
  },
  locales: { default: 'ar', enabled: ['ar', 'en', 'ur', 'hi', 'bn', 'fil'] },
  phone: { default_dial: '+966', national_number_pattern: '^5\\d{8}$', trunk_prefix: '0', national_length: 9 },
  /**
   * Emergency codes from the CST National Numbering Plan (Annex 12, cst.gov.sa/about/Numbering):
   * 997 Saudi Red Crescent, 998 Civil Defense, 999 Police, 911 Ministry of Interior — the unified
   * number, answered in the Makkah, Madinah, Riyadh and Eastern Province centres; the dedicated
   * numbers work Kingdom-wide. Cross-checked against the GOV.SA emergency contact list.
   */
  emergency_numbers: { ambulance: '997', police: '999', fire: '998', unified: '911' },
  branding: { operated_by: null },
  /**
   * Step 8 as data: the gateway list is in the exact auto-selection order `selectGateway` has always
   * used (the insertion order of REQUIRED_KEY in payment-gateway.ts: stripe, tap, moyasar, hyperpay),
   * and the methods are the exact list the capabilities endpoints advertise today — so expressing SA
   * payments as config changes nothing. `payment-gateway-registry.spec.ts` pins both equivalences.
   */
  payments: {
    gateways: ['stripe', 'tap', 'moyasar', 'hyperpay'],
    methods: [
      { id: 'card', kind: 'online' },
      { id: 'apple-pay', kind: 'online' },
      { id: 'google-pay', kind: 'online' },
    ],
    settlement_currency: 'SAR',
  },
};
