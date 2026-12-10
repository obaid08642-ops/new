const fs = require('node:fs');
const path = require('node:path');

// ASO source-of-truth guard (SEO programme Phase 12, patient store-listing):
// the listing files are the canonical store copy. This test keeps them
// complete, inside the store field limits (verified against the current
// App Store Connect / Play Console documentation on 2026-12-09 — see
// docs/seo-foundation.md §12), honest about their status, free of competitor
// names, and in agreement with app.json. It mirrors the provider app's guard
// (provider-app/store-listing.test.js) so neither listing can drift silently.
describe('Patient store-listing source of truth', () => {
  const root = process.cwd();
  const listingDir = path.join(root, 'store-listing');
  const FILES = [
    ['sa', 'ar'], ['sa', 'en'], ['sa', 'ur'], ['sa', 'hi'], ['sa', 'bn'], ['sa', 'fil'],
    ['eg', 'ar'], ['eg', 'en'],
  ];
  const LIMITS = { title: 30, subtitle: 30, shortDescription: 80, keywords: 100, fullDescription: 4000 };
  const load = (market, locale) =>
    JSON.parse(fs.readFileSync(path.join(listingDir, market, `${locale}.json`), 'utf8'));

  it('ships the full market x locale inventory plus the README', () => {
    expect(fs.existsSync(path.join(listingDir, 'README.md'))).toBe(true);
    for (const [market, locale] of FILES) {
      expect(fs.existsSync(path.join(listingDir, market, `${locale}.json`))).toBe(true);
    }
  });

  it('every file names its own market and locale and carries all listing fields', () => {
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      expect(file.market).toBe(market.toUpperCase());
      expect(file.locale).toBe(locale);
      for (const field of Object.keys(LIMITS)) {
        expect(typeof file[field]).toBe('string');
        expect(file[field].length).toBeGreaterThan(0);
      }
      expect(typeof file.status).toBe('string');
      expect(typeof file.sourceStrings).toBe('string');
    }
  });

  it('every field stays within the store character limits', () => {
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      for (const [field, limit] of Object.entries(LIMITS)) {
        expect(file[field].length).toBeLessThanOrEqual(limit);
      }
    }
  });

  it('keyword fields are comma-separated with no spaces after commas, no empty or duplicate tokens', () => {
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      expect(file.keywords).not.toContain(', ');
      const tokens = file.keywords.split(',');
      expect(tokens.every((w) => w.trim().length > 0)).toBe(true);
      const folded = tokens.map((w) => w.trim().toLowerCase());
      expect(new Set(folded).size).toBe(folded.length);
    }
  });

  it('no listing field names a competitor (the keyword programme denylist)', () => {
    const denied = ['vezeeta', 'okadoc', 'altibbi', 'فيزيتا'];
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      const all = [file.title, file.subtitle, file.shortDescription, file.keywords, file.fullDescription]
        .join('\n')
        .toLowerCase();
      for (const name of denied) {
        expect(all).not.toContain(name);
      }
    }
  });

  it('authored-locale keyword tokens stay inside the evidenced vocabulary (docs/seo-foundation.md §12)', () => {
    // Every token must trace to a keyword-registry family or a feature the app
    // itself evidences. A new token fails here until its provenance is
    // recorded in §12 — that friction is the point of the guard.
    const allowed = {
      en: new Set([
        'doctor', 'pharmacy', 'lab tests', 'radiology', 'home nursing',
        'consultation', 'medicine', 'health records', 'appointment',
      ]),
      ar: new Set([
        'طبيب', 'صيدلية', 'تحاليل', 'أشعة', 'تمريض منزلي', 'استشارة طبية',
        'أسعار الأدوية', 'حجز موعد', 'وصفة طبية', 'سجل صحي',
      ]),
    };
    for (const locale of ['en', 'ar']) {
      for (const market of ['sa', 'eg']) {
        const tokens = load(market, locale).keywords.split(',').map((w) => w.trim());
        for (const token of tokens) {
          expect(allowed[locale].has(token)).toBe(true);
        }
      }
    }
  });

  it('status discipline: SA ar/en authored, SA other locales DRAFT pending certification, EG DRAFT pending launch', () => {
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      if (market === 'sa' && (locale === 'ar' || locale === 'en')) {
        expect(file.status).toContain('authored');
      } else if (market === 'sa') {
        expect(file.status).toContain('DRAFT');
        expect(file.status).toContain('certification');
      } else {
        expect(file.status).toContain('DRAFT');
        expect(file.status).toContain('EG launch');
      }
    }
  });

  it('EG files carry the launch-variant note and claim no non-ar/en locales', () => {
    for (const locale of ['ar', 'en']) {
      const file = load('eg', locale);
      expect(typeof file.note).toBe('string');
      expect(file.note.length).toBeGreaterThan(0);
    }
    for (const locale of ['ur', 'hi', 'bn', 'fil']) {
      expect(fs.existsSync(path.join(listingDir, 'eg', `${locale}.json`))).toBe(false);
    }
  });

  it('app.json expo.description agrees with the canonical SA en shortDescription', () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
    expect(config.description).toBe(load('sa', 'en').shortDescription);
  });
});
