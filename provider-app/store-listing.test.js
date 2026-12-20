const fs = require('node:fs');
const path = require('node:path');

// ASO source-of-truth guard (SEO programme, provider store-listing):
// the listing files are the canonical store copy. This test keeps them
// complete, inside the store field limits, honest about their status, and
// in agreement with app.json (the patient app's mirror rule, automated).
describe('Provider store-listing source of truth', () => {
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

  it('keyword fields are comma-separated with no spaces after commas', () => {
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      expect(file.keywords).not.toContain(', ');
      expect(file.keywords.split(',').every((w) => w.trim().length > 0)).toBe(true);
    }
  });

  it('status discipline: SA ar/en are authored, everything else is an honest DRAFT', () => {
    for (const [market, locale] of FILES) {
      const file = load(market, locale);
      if (market === 'sa' && (locale === 'ar' || locale === 'en')) {
        expect(file.status).toContain('authored');
      } else {
        expect(file.status).toContain('DRAFT');
      }
    }
  });

  it('EG files carry the launch-variant note', () => {
    for (const locale of ['ar', 'en']) {
      const file = load('eg', locale);
      expect(typeof file.note).toBe('string');
      expect(file.note.length).toBeGreaterThan(0);
    }
  });

  it('app.json expo.description agrees with the canonical SA en shortDescription', () => {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
    expect(config.description).toBe(load('sa', 'en').shortDescription);
  });
});
