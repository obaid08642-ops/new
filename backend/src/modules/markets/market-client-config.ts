import { MarketContext } from './market-context';
import { EmergencyNumbers } from './market-config.types';
import { MarketHoliday } from './market-config.types';
import { AddressTemplate } from './plugins/address-template';
import { pluginsFor } from './plugins/registry';

/** What a client may know about its market. A subset of MarketConfig: no tax scheme, gateway or internal ids. */
export interface MarketClientConfig {
  market_id: string;
  country: string;
  config_version: number;
  currency: { code: string; exponent: number };
  timezone: string;
  locales: { default: string; enabled: string[] };
  weekend: string[];
  /** The market's dated closure days (empty when none are recorded); pickers honour them beside the weekend. */
  holidays: MarketHoliday[];
  phone: { default_dial: string; national_number_pattern: string; trunk_prefix: string; national_length: number };
  emergency_numbers: EmergencyNumbers;
  address_template: AddressTemplate;
  /** Text for "operated by <name>"; null = no partner line. The logo and identity never vary. */
  operated_by: string | null;
  /**
   * EG-4: markets a client country picker may offer - SERVED markets only
   * (pilot/live/internal_test), launch market first. A draft market (Egypt before
   * the governed pilot flip) is never offered, so the picker can never send a
   * choice the middleware would 400.
   */
  available_markets: { market_id: string; country: string }[];
  /** EG-4: how this market was resolved (choice/account/ip/default; 'header' = legacy explicit-choice label). */
  resolution_source: MarketContext['source'];
}

/** Pure: the client view of a resolved MarketContext. `available` = served markets for the picker (defaults to just this market). */
export function marketClientConfig(ctx: MarketContext, available?: { market_id: string; country: string }[]): MarketClientConfig {
  const c = ctx.config;
  return {
    market_id: ctx.market_id,
    country: ctx.country,
    config_version: ctx.config_version,
    currency: { code: c.currency.code, exponent: c.currency.exponent },
    timezone: c.timezone,
    locales: { default: c.locales.default, enabled: [...c.locales.enabled] },
    weekend: [...c.calendar.weekend],
    holidays: (c.calendar.holidays ?? []).map((h) => ({ ...h })),
    phone: { default_dial: c.phone.default_dial, national_number_pattern: c.phone.national_number_pattern, trunk_prefix: c.phone.trunk_prefix, national_length: c.phone.national_length },
    emergency_numbers: { ...c.emergency_numbers },
    address_template: pluginsFor(ctx.market_id, c).address,
    operated_by: c.branding.operated_by,
    available_markets: available?.length ? available : [{ market_id: ctx.market_id, country: ctx.country }],
    resolution_source: ctx.source,
  };
}
