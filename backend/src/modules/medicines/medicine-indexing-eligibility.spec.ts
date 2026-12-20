import { indexingEligibilityOnReview, medicineIndexingGaps } from './medicine-indexing-eligibility';
import { expectedPublication } from '../events/catalog-publication.service';

/**
 * S4 guard: the indexing activation path for medicines. Approved + complete
 * becomes indexable; approved + incomplete does not; unapproved never does.
 * The governance triple itself is unchanged (expectedPublication still
 * requires public_eligibility + approved + indexing_eligibility).
 */
describe('medicine indexing eligibility (S4)', () => {
  const complete = {
    id: 'm1', name_ar: 'بانادول', name_en: 'Panadol', slug: 'panadol',
    price: 12.5, image: 'https://cdn.example/p.png', is_deleted: false,
  };

  it('approved + complete => indexable', () => {
    expect(medicineIndexingGaps(complete)).toEqual([]);
    expect(indexingEligibilityOnReview(complete, true)).toBe(true);
  });

  it('a per-locale slug alone satisfies the URL requirement', () => {
    const m = { ...complete, slug: undefined, translations: { ur: { slug: 'panadol-ur' } } };
    expect(indexingEligibilityOnReview(m, true)).toBe(true);
  });

  it('image is not required (the image sitemap filters separately)', () => {
    expect(indexingEligibilityOnReview({ ...complete, image: undefined }, true)).toBe(true);
  });

  it.each([
    ['no slug anywhere', { ...complete, slug: '', translations: {} }, 'slug'],
    ['no name', { ...complete, name_ar: ' ', name_en: '' }, 'name'],
    ['zero price', { ...complete, price: 0 }, 'price'],
    ['missing price', { ...complete, price: undefined }, 'price'],
    ['deleted', { ...complete, is_deleted: true }, 'deleted'],
  ])('approved + incomplete (%s) => not indexable', (_label, m, gap) => {
    expect(medicineIndexingGaps(m as never)).toContain(gap);
    expect(indexingEligibilityOnReview(m as never, true)).toBe(false);
  });

  it('unapproved => never indexable, however complete', () => {
    expect(indexingEligibilityOnReview(complete, false)).toBe(false);
    expect(indexingEligibilityOnReview(null, true)).toBe(false);
    expect(indexingEligibilityOnReview(undefined, true)).toBe(false);
  });

  it('the governance triple is unchanged: indexing alone never publishes', () => {
    const base = { ...complete, indexing_eligibility: true };
    expect(expectedPublication('medicine', { ...base, public_eligibility: false, medical_review_status: 'approved' }))
      .toEqual({ published: false, indexable: false });
    expect(expectedPublication('medicine', { ...base, public_eligibility: true, medical_review_status: 'pending' }))
      .toEqual({ published: false, indexable: false });
    expect(expectedPublication('medicine', { ...base, public_eligibility: true, medical_review_status: 'approved' }))
      .toEqual({ published: true, indexable: true });
  });
});
