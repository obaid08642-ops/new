import { resolveMedicinePublicDto } from './med-i18n';

// SEO Phase 5 (5.3): the public product DTO carries the date of the last medical review — the freshness
// line the product page renders. Owner decision 2026-10-16 (public-medicine.ts) made that date public;
// the review status itself stays internal, and an unparseable value must send nothing (never a fake date).
describe('public medicine DTO — last_reviewed freshness field', () => {
  const doc = { id: 'med-1', name_ar: 'بنادول', name_en: 'Panadol' };

  it('carries a Date as its ISO string', () => {
    const out: any = resolveMedicinePublicDto({ ...doc, last_reviewed: new Date('2026-10-16T08:30:00.000Z') }, 'en');
    expect(out.last_reviewed).toBe('2026-10-16T08:30:00.000Z');
  });

  it('carries a stored ISO string unchanged', () => {
    const out: any = resolveMedicinePublicDto({ ...doc, last_reviewed: '2026-09-01T00:00:00.000Z' }, 'ar');
    expect(out.last_reviewed).toBe('2026-09-01T00:00:00.000Z');
  });

  it('sends null when the record was never reviewed', () => {
    const out: any = resolveMedicinePublicDto({ ...doc }, 'en');
    expect(out.last_reviewed).toBeNull();
  });

  it('sends null for an unparseable value instead of inventing a date', () => {
    const out: any = resolveMedicinePublicDto({ ...doc, last_reviewed: 'not-a-date' }, 'en');
    expect(out.last_reviewed).toBeNull();
  });
});
