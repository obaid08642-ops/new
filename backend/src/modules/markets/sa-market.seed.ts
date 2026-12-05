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
  calendar: { weekend: ['friday', 'saturday'] },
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
