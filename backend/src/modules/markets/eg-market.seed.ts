import { MarketConfig, MarketInfo, OperatorInfo } from './market-config.types';

/**
 * Market: Egypt — status `draft`, seeded but NOT SERVED (middleware refuses draft markets).
 * Owner order 2026-12-10: Egypt launch ASAP, Egypt default once served. Seeding the draft
 * row/config now makes activation a governed status flip (draft -> pilot -> live) after
 * backfill/data/legal gates, never a code scramble. No Egypt traffic can reach it while draft.
 *
 * Sources: docs/research/eg-*.md (2026-12-04 research pass). Values marked DRAFT are
 * placeholders pending the owner/lawyer/accountant answers listed there — never treat
 * a DRAFT value as a legal fact.
 */
export const EG_MARKET_ID = 'EG';

/** The Egyptian operating partner (legal entity) does not exist yet — owner item. */
export const EG_OPERATOR: OperatorInfo = { id: 'op-eg-unassigned', legal_name: null, tax_registration: null };

export const EG_MARKET: MarketInfo = { id: EG_MARKET_ID, country: 'EG', operator_id: EG_OPERATOR.id, status: 'draft' };

export const EG_CONFIG_V1: MarketConfig = {
  /** EGP: ISO 4217, 100 piastres — exponent 2 (same shape as SAR; NOT the BH 3-digit case). */
  currency: { code: 'EGP', exponent: 2 },
  /**
   * DRAFT — no `eg-vat` plugin exists and nothing may compute tax from this row yet.
   * Research (docs/research/eg-payments.md): Egypt's standard VAT rate is 14%
   * (Law 67/2016) BUT health services are VAT-EXEMPT (schedule item 39, excl.
   * cosmetic/slimming). The 14 below is the statutory standard rate kept only as a
   * placeholder — the VAT treatment of the platform's COMMISSION is unverified and
   * needs tax counsel, and the operator's ETA e-invoice / e-receipt duties (health
   * was in e-receipt Phase 4/7) are an open accountant question (EG-A1).
   */
  tax: { scheme: 'eg-vat-unconfirmed', vat_percent: 14, inclusive: false },
  timezone: 'Africa/Cairo',
  calendar: { weekend: ['friday', 'saturday'] },
  /** Egypt v1 scope (LEAD_APPROVAL §E): Arabic first; English enabled (platform pair). */
  locales: { default: 'ar', enabled: ['ar', 'en'] },
  /**
   * +20 rules (LEAD_APPROVAL §E): mobiles type 0 + 10 digits (010/011/012/015 …);
   * without the trunk 0 the national number is 10 digits starting with 1.
   */
  phone: { default_dial: '+20', national_number_pattern: '^1\\d{9}$', trunk_prefix: '0', national_length: 10 },
  /**
   * Emergency numbers — VERIFIED 2026-12-04 (FP-A-47 facts pass): Egypt's Ministry of Interior
   * public-service numbers (moi.gov.eg), allocated by the NTRA — police 122, ambulance 123,
   * civil protection (fire) 180; corroborated by the UK FCDO's Egypt travel advice. A unified
   * number (112 is claimed by some secondary sources) could NOT be verified to that standard,
   * so `unified` is deliberately absent — never seed a guessed emergency number.
   */
  emergency_numbers: { ambulance: '123', police: '122', fire: '180' },
  /** The operator legal entity is unnamed until the owner's partner decision lands. */
  branding: { operated_by: null },
  /**
   * Egypt v1 payments (LEAD_APPROVAL §E): cash on service FIRST. No gateway id is
   * listed: no Egypt-local adapter exists in payment-gateway.ts ('stripe' | 'tap' |
   * 'moyasar' | 'hyperpay'), and FP-B-16 (aggregator: card / wallets / Fawry-style
   * reference via Paymob-class aggregator) stays frozen until the aggregator account
   * exists (owner item). The single method below is the cash-on-service method the
   * capabilities responses would advertise once the market is wired — it is not
   * reachable while the market is `draft`.
   */
  payments: {
    gateways: [],
    methods: [{ id: 'cash-on-service', kind: 'offline' }],
    settlement_currency: 'EGP',
  },
};
