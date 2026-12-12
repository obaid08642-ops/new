import { DICTIONARY, I18nService, currencyLabel } from './i18n.service';

/**
 * EG-10 follow-up: `notif.payment_received.body` hardcoded ر.س/SAR, so an
 * Egyptian payment would have been announced in Saudi riyals. The template now
 * carries `{currency}`; the code stored in params (stamped from the booking's
 * market on the event, EG-10) is localized at render time. Legacy rows/events
 * without a code must render today's Saudi text byte-identical.
 */
describe('notif.payment_received currency (EG-10 follow-up)', () => {
  const svc = new I18nService();
  const KEY = 'notif.payment_received.body';

  it('announces an EG payment in pounds, never riyals (ar + en parity)', () => {
    expect(svc.t(KEY, 'ar', { amount: 150, currency: 'EGP' })).toBe('تم تأكيد دفعتك بقيمة 150 جنيه بنجاح');
    expect(svc.t(KEY, 'en', { amount: 150, currency: 'EGP' })).toBe('Your payment of 150 EGP was confirmed');
  });

  it('keeps an SA payment byte-identical to the old hardcoded text', () => {
    expect(svc.t(KEY, 'ar', { amount: 150, currency: 'SAR' })).toBe('تم تأكيد دفعتك بقيمة 150 ر.س بنجاح');
    expect(svc.t(KEY, 'en', { amount: 150, currency: 'SAR' })).toBe('Your payment of 150 SAR was confirmed');
  });

  it('renders legacy rows without a currency param as Saudi, placeholder never leaking', () => {
    expect(svc.t(KEY, 'ar', { amount: 150 })).toBe('تم تأكيد دفعتك بقيمة 150 ر.س بنجاح');
    expect(svc.t(KEY, 'en', { amount: 150 })).toBe('Your payment of 150 SAR was confirmed');
    expect(svc.t(KEY, 'ar')).not.toContain('{currency}');
    expect(svc.t(KEY, 'en', {})).not.toContain('{currency}');
  });

  it('never guesses another market from a malformed code', () => {
    for (const bad of ['', '  ', 'EG', 'EGPP', 'E1P', null, undefined, 42, {}, ['EGP']]) {
      expect(svc.t(KEY, 'en', { amount: 1, currency: bad })).toBe('Your payment of 1 SAR was confirmed');
      expect(svc.t(KEY, 'ar', { amount: 1, currency: bad })).toBe('تم تأكيد دفعتك بقيمة 1 ر.س بنجاح');
    }
  });

  it('normalizes case/whitespace and prints unknown codes verbatim in both languages', () => {
    expect(svc.t(KEY, 'ar', { amount: 9, currency: ' egp ' })).toBe('تم تأكيد دفعتك بقيمة 9 جنيه بنجاح');
    expect(svc.t(KEY, 'ar', { amount: 9, currency: 'KWD' })).toBe('تم تأكيد دفعتك بقيمة 9 KWD بنجاح');
    expect(svc.t(KEY, 'en', { amount: 9, currency: 'KWD' })).toBe('Your payment of 9 KWD was confirmed');
  });

  it('serves unsupported locales the English EGP text, never Arabic (18.2 fallback)', () => {
    for (const lang of ['hi', 'bn', 'fil', 'tl']) {
      expect(svc.t(KEY, lang as any, { amount: 150, currency: 'EGP' })).toBe('Your payment of 150 EGP was confirmed');
    }
  });

  it('leaves the ur entry as it was (no amount/currency placeholder to fill)', () => {
    expect(svc.t(KEY, 'ur', { amount: 150, currency: 'EGP' })).toBe('موصول');
  });

  it('ar/en templates carry the same placeholders and no hardcoded currency', () => {
    for (const lang of ['ar', 'en'] as const) {
      expect(DICTIONARY[KEY][lang]).toContain('{amount}');
      expect(DICTIONARY[KEY][lang]).toContain('{currency}');
      expect(DICTIONARY[KEY][lang]).not.toMatch(/SAR|EGP|ر\.س|جنيه/);
    }
  });

  it('currencyLabel localizes known codes and defaults only when absent/malformed', () => {
    expect(currencyLabel('EGP', 'ar')).toBe('جنيه');
    expect(currencyLabel('EGP', 'en')).toBe('EGP');
    expect(currencyLabel('SAR', 'ar')).toBe('ر.س');
    expect(currencyLabel('SAR', 'en')).toBe('SAR');
    expect(currencyLabel(undefined, 'ar')).toBe('ر.س');
    expect(currencyLabel('nope', 'en')).toBe('SAR');
  });
});
