import { NotFoundException } from '@nestjs/common';
import { ProviderBadgeController } from './provider-badge.controller';
import { runWithMarketContext } from '../markets/market-context';

/**
 * The public provider badge read `provider_profiles` market-blind and
 * hardcoded the launch origin: an Egypt-stamped provider got a Saudi
 * canonical/embed, and a Saudi provider's badge answered on the Egypt
 * surface. `provider_profiles` is market-stamped, so the badge follows the
 * stamped rules of the other public provider reads (non-launch = exact
 * stamp; launch = stamp or unstamped legacy; no context = today's global
 * read), and the snippet origin is the provider's own market surface.
 */
describe('provider badge: market-scoped read, provider-market origin', () => {
  const verified = { status: 'active', medical_review_status: 'approved', public_eligibility: true };
  const rows: any[] = [
    { id: 'doc-sa', slug: 'dr-sa', market_id: 'SA', display_name_ar: 'د. سعودي', display_name_en: 'Dr Saudi', ...verified },
    { id: 'doc-legacy', slug: 'dr-legacy', display_name_ar: 'د. قديم', display_name_en: 'Dr Legacy', ...verified },
    { id: 'doc-eg', slug: 'dr-eg', market_id: 'EG', display_name_ar: 'د. مصري', display_name_en: 'Dr Egypt', ...verified },
    { id: 'doc-bh', slug: 'dr-bh', market_id: 'BH', display_name_ar: 'د. بحريني', display_name_en: 'Dr Bahrain', ...verified },
  ];

  // Minimal matcher for the filter shapes this controller builds
  // ($or identity, $and stamped-market clauses incl. $exists/null).
  const matches = (row: any, filter: any): boolean =>
    Object.entries(filter).every(([key, cond]: [string, any]) => {
      if (key === '$or') return cond.some((c: any) => matches(row, c));
      if (key === '$and') return cond.every((c: any) => matches(row, c));
      if (cond && typeof cond === 'object' && '$exists' in cond) {
        return cond.$exists ? row[key] !== undefined : row[key] === undefined;
      }
      return (row[key] ?? null) === cond;
    });

  const ctl = () =>
    new ProviderBadgeController({
      collection: () => ({ findOne: async (filter: any) => rows.find((r) => matches(r, filter)) ?? null }),
    } as any);
  const inMarket = <T>(market_id: string, fn: () => Promise<T>) =>
    runWithMarketContext({ market_id } as any, fn);

  it('Egypt request: a Saudi provider badge is not-found, never the Saudi snippet', async () => {
    await expect(inMarket('EG', () => ctl().badge('doc-sa'))).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('EG', () => ctl().badge('doc-legacy'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('Egypt request: an Egypt provider badge points at the Egypt origin', async () => {
    const out: any = await inMarket('EG', () => ctl().badge('doc-eg'));
    expect(out.canonical_url).toBe('https://eg.nabd.plus/ar/doctor/dr-eg');
    expect(out.embed_html).toContain('https://eg.nabd.plus/ar/doctor/dr-eg');
    expect(out.embed_html).toContain('https://eg.nabd.plus/badge-verified.svg');
    expect(out.embed_html).not.toContain('www.nabd.plus');
  });

  it('Saudi request: stamped + unstamped legacy badges unchanged, Egypt provider excluded', async () => {
    const sa: any = await inMarket('SA', () => ctl().badge('doc-sa'));
    expect(sa.canonical_url).toBe('https://www.nabd.plus/ar/doctor/dr-sa');
    const legacy: any = await inMarket('SA', () => ctl().badge('doc-legacy'));
    expect(legacy.canonical_url).toBe('https://www.nabd.plus/ar/doctor/dr-legacy');
    await expect(inMarket('SA', () => ctl().badge('doc-eg'))).rejects.toBeInstanceOf(NotFoundException);
  });

  it('no request context keeps today\'s read, origin still follows the provider stamp', async () => {
    const sa: any = await ctl().badge('doc-sa');
    expect(sa.canonical_url).toBe('https://www.nabd.plus/ar/doctor/dr-sa');
    const eg: any = await ctl().badge('doc-eg');
    expect(eg.canonical_url).toBe('https://eg.nabd.plus/ar/doctor/dr-eg');
  });

  it('a stamp with no described surface fails closed instead of the Saudi origin', async () => {
    await expect(ctl().badge('doc-bh')).rejects.toBeInstanceOf(NotFoundException);
    await expect(inMarket('BH', () => ctl().badge('doc-bh'))).rejects.toBeInstanceOf(NotFoundException);
  });
});
