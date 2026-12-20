import { MedicinesService } from './medicines.service';
import { runWithMarketContext } from '../markets/market-context';

/**
 * aggregateStock market scope: `pharmacy_inventory` is a stamped family
 * (MARKET_BACKFILL_COLLECTIONS) — unstamped rows are launch-market (SA)
 * legacy. The public stock total must count only the request market's
 * inventory: SA keeps unstamped + SA-stamped, a non-launch market matches
 * only its own stamped rows, and no request context keeps the legacy
 * global read. The denormalized counters on the medicine are global
 * launch counters, so a non-launch scoped read must never overwrite them
 * with a market subset.
 */
const ctx = (market_id: string) => ({ market_id } as any);

function matches(row: any, filter: any): boolean {
  return Object.entries(filter ?? {}).every(([key, cond]: [string, any]) => {
    if (key === '$and') return cond.every((c: any) => matches(row, c));
    if (key === '$or') return cond.some((c: any) => matches(row, c));
    const value = row[key];
    if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
      if ('$exists' in cond) return (key in row) === cond.$exists;
      if ('$ne' in cond) return value !== cond.$ne;
    }
    return value === cond;
  });
}

const INVENTORY = [
  { medicine_id: 'med-1', is_available: true, stock_qty: 10 },
  { medicine_id: 'med-1', is_available: true, stock_qty: 5, market_id: 'SA' },
  { medicine_id: 'med-1', is_available: true, stock_qty: 7, market_id: 'EG' },
  { medicine_id: 'med-1', is_available: false, stock_qty: 100, market_id: 'EG' },
  { medicine_id: 'med-2', is_available: true, stock_qty: 100, market_id: 'EG' },
];

function build() {
  const updates: any[] = [];
  const model: any = {
    db: {
      models: {
        PharmacyInventory: {
          aggregate: async (pipeline: any[]) => {
            const match = pipeline.find((s) => s.$match)?.$match ?? {};
            const rows = INVENTORY.filter((r) => matches(r, match));
            if (!rows.length) return [];
            return [{ total: rows.reduce((a, r) => a + r.stock_qty, 0), n: rows.filter((r) => r.stock_qty > 0).length }];
          },
        },
      },
    },
    updateOne: async (filter: any, update: any) => { updates.push({ filter, update }); },
  };
  const svc: any = Object.assign(Object.create(MedicinesService.prototype), {
    model,
    conn: { collection: () => ({ insertOne: async () => undefined }) },
  });
  svc.getPublicById = async () => ({ id: 'med-1', name_en: 'Med', price: 10, aggregate_stock: 999, pharmacies_count: 99 });
  return { svc: svc as MedicinesService, updates };
}

const aggregateWrites = (updates: any[]) => updates.filter((u) => u.update?.$set?.aggregate_stock !== undefined);

describe('aggregateStock market scope', () => {
  it('EG stock counts only EG-stamped inventory, never launch legacy', async () => {
    const { svc } = build();
    const out = await runWithMarketContext(ctx('EG'), () => svc.aggregateStock('med-1'));
    expect(out).toEqual({ aggregate_stock: 7, pharmacies_count: 1, in_stock: true });
  });

  it('SA stock keeps unstamped legacy + SA-stamped, excludes EG', async () => {
    const { svc } = build();
    const out = await runWithMarketContext(ctx('SA'), () => svc.aggregateStock('med-1'));
    expect(out).toEqual({ aggregate_stock: 15, pharmacies_count: 2, in_stock: true });
  });

  it('no request context keeps the legacy global read', async () => {
    const { svc } = build();
    const out = await svc.aggregateStock('med-1');
    expect(out).toEqual({ aggregate_stock: 22, pharmacies_count: 3, in_stock: true });
  });

  it('EG details serves EG stock but never overwrites the global denormalized counters', async () => {
    const { svc, updates } = build();
    const out: any = await runWithMarketContext(ctx('EG'), () => svc.details('med-1'));
    expect(out.stock_status).toEqual({ aggregate_stock: 7, pharmacies_count: 1, in_stock: true });
    expect(aggregateWrites(updates)).toEqual([]);
  });

  it('SA details still refreshes the denormalized counters from SA stock', async () => {
    const { svc, updates } = build();
    const out: any = await runWithMarketContext(ctx('SA'), () => svc.details('med-1'));
    expect(out.stock_status.aggregate_stock).toBe(15);
    expect(aggregateWrites(updates)).toEqual([
      { filter: { id: 'med-1' }, update: { $set: { aggregate_stock: 15, pharmacies_count: 2 } } },
    ]);
  });
});
