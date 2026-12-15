import { MedicinesService } from './medicines.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * Market scope of the public medicine DETAIL family (GET /medicines/:id, /:id/details,
 * /:id/alternatives, /:id/frequently-bought-together, and the availability gate that reads
 * through getPublicById). The list reads were scoped in M-02 (registrations decide what a
 * market offers); a direct-id read must not hand another market's medicine to this market's
 * surface, and the alternatives / bought-together rows beside it are scoped the same way.
 * The fake model really applies the id clauses of every filter, so these are behaviour
 * tests, not filter-shape snapshots.
 */
const ROWS = [
  { id: 'm-sa', name_en: 'Saudi Med', active_ingredient: 'paracetamol', price: 10, requires_prescription: false },
  { id: 'm-eg', name_en: 'Egypt Med', active_ingredient: 'paracetamol', price: 20, requires_prescription: false },
  { id: 'm-alt-sa', name_en: 'Saudi Alt', active_ingredient: 'paracetamol', price: 11, requires_prescription: false },
  { id: 'm-alt-eg', name_en: 'Egypt Alt', active_ingredient: 'paracetamol', price: 21, requires_prescription: false },
];
const OFFERED: Record<string, string[]> = {
  SA: ['m-sa', 'm-alt-sa'],
  EG: ['m-eg', 'm-alt-eg'],
};

function matches(row: any, filter: any): boolean {
  for (const [key, clause] of Object.entries(filter ?? {})) {
    if (key === '$and') {
      if (!(clause as any[]).every((c) => matches(row, c))) return false;
    } else if (key === 'id') {
      if (typeof clause === 'string') { if (row.id !== clause) return false; }
      else if (clause && typeof clause === 'object') {
        const c = clause as any;
        if (Array.isArray(c.$in) && !c.$in.map(String).includes(String(row.id))) return false;
        if (c.$ne !== undefined && row.id === c.$ne) return false;
      }
    } else if (key === 'active_ingredient') {
      if (row.active_ingredient !== clause) return false;
    }
    // every other clause is the public-catalogue gate, which all fixture rows pass
  }
  return true;
}

function build(offered: Record<string, string[]> = OFFERED) {
  const model: any = {
    db: { models: {} },
    findOne: async (filter: any) => ROWS.find((r) => matches(r, filter)) ?? null,
    find: (filter: any) => ({ limit: async () => ROWS.filter((r) => matches(r, filter)) }),
    updateOne: () => ({ catch: () => undefined }),
  };
  const conn: any = {
    collection: (name: string) => name === 'pharmacy_orders'
      ? { aggregate: () => ({ toArray: async () => [{ _id: 'm-alt-sa', orders: 9 }, { _id: 'm-alt-eg', orders: 5 }] }) }
      : { insertOne: () => Promise.resolve() },
  };
  const catalogueRegs: any = {
    offeredConceptIds: jest.fn(async (_kind: string, market: string) => offered[market] ?? []),
  };
  const svc: any = Object.assign(Object.create(MedicinesService.prototype), { model, conn, catalogueRegs, redis: undefined });
  return svc as MedicinesService;
}

const ctx = (market_id: string) => ({ market_id } as any);

describe('public medicine detail market scope', () => {
  it('Egypt surface: a medicine Egypt does not offer answers not-found by direct id, its own medicine answers', async () => {
    const svc = build();
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(svc.getPublicById('m-sa')).rejects.toThrow();
      await expect(svc.getPublicById('m-eg')).resolves.toMatchObject({ id: 'm-eg' });
    });
  });

  it('Saudi surface: an Egypt-only medicine answers not-found, the Saudi medicine answers', async () => {
    const svc = build();
    await runWithMarketContext(ctx('SA'), async () => {
      await expect(svc.getPublicById('m-eg')).rejects.toThrow();
      await expect(svc.getPublicById('m-sa')).resolves.toMatchObject({ id: 'm-sa' });
    });
  });

  it('Egypt with no registrations yet offers nothing: direct id is closed, never the launch catalogue', async () => {
    const svc = build({ SA: OFFERED.SA, EG: [] });
    await runWithMarketContext(ctx('EG'), async () => {
      await expect(svc.getPublicById('m-sa')).rejects.toThrow();
      await expect(svc.getPublicById('m-eg')).rejects.toThrow();
    });
  });

  it('launch market with no registrations configured keeps today\'s catalogue (correct-market rows never hidden)', async () => {
    const svc = build({ SA: [], EG: OFFERED.EG });
    await runWithMarketContext(ctx('SA'), async () => {
      await expect(svc.getPublicById('m-sa')).resolves.toMatchObject({ id: 'm-sa' });
    });
  });

  it('no request context (jobs/internal) keeps the global read', async () => {
    const svc = build();
    await expect(svc.getPublicById('m-sa')).resolves.toMatchObject({ id: 'm-sa' });
  });

  it('alternatives beside an Egypt medicine are only the alternatives Egypt offers', async () => {
    const svc = build();
    const rows: any[] = await runWithMarketContext(ctx('EG'), () => svc.alternatives('m-eg'));
    expect(rows.map((r) => r.id)).toEqual(['m-alt-eg']);
  });

  it('details alternatives are scoped the same way', async () => {
    const svc = build();
    const out: any = await runWithMarketContext(ctx('EG'), () => svc.details('m-eg'));
    expect(out.id).toBe('m-eg');
    expect(out.alternatives.map((r: any) => r.id)).toEqual(['m-alt-eg']);
  });

  it('frequently-bought-together rows are intersected with what the market offers', async () => {
    const svc = build();
    const out = await runWithMarketContext(ctx('EG'), () => svc.frequentlyBoughtTogether('m-eg'));
    expect(out.map((r) => r.med.id)).toEqual(['m-alt-eg']);
  });
});
