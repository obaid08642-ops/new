import { PREGNANCY_WEEK_IMAGE_HOSTS } from './pregnancy-weeks.dto';
import { PREGNANCY_WEEK_SEED, pregnancyWeekImageUrl } from './pregnancy-weeks.seed';

describe('pregnancy week seed (owner replacement set, weeks 3-40)', () => {
  it('covers gestational weeks 3-40 exactly once, in order', () => {
    expect(PREGNANCY_WEEK_SEED.map((row) => row.week)).toEqual(Array.from({ length: 38 }, (_, i) => i + 3));
  });

  it('points every week at its new CDN master image and nothing from the retired set', () => {
    for (const row of PREGNANCY_WEEK_SEED) {
      expect(row.image_url).toBe(pregnancyWeekImageUrl(row.week));
      expect(row.image_url).toMatch(/^https:\/\/cdn\.nabd\.plus\/maternity\/fetus\/week_\d+\.webp$/);
      expect(PREGNANCY_WEEK_IMAGE_HOSTS).toContain(new URL(row.image_url).hostname);
      expect(row.image_url).not.toContain('@');
      expect(row.image_url).not.toContain('fetus_week');
    }
    expect(new Set(PREGNANCY_WEEK_SEED.map((row) => row.image_url)).size).toBe(38);
  });

  it('carries an Arabic size line and staged development text inside the catalogue limits', () => {
    for (const row of PREGNANCY_WEEK_SEED) {
      expect(row.size_ar.trim().length).toBeGreaterThan(0);
      expect(row.size_ar.length).toBeLessThanOrEqual(200);
      expect(row.development_ar.trim().length).toBeGreaterThan(0);
      expect(row.development_ar.length).toBeLessThanOrEqual(2000);
      expect(row.development_ar).not.toMatch(/\[\d+\]/);
    }
  });
});
