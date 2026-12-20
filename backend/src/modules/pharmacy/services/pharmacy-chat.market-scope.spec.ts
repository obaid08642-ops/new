import { runWithMarketContext } from '../../markets/market-context';
import { PharmacyChatService } from './pharmacy-chat.service';

/**
 * M-04 cross-market fixture for the chat thread list: pharmacy_chat_threads rows are born
 * stamped (M-01), so a patient's thread list inside one market's request returns that market's
 * threads only; a context-less call is unchanged. The fake threads repository deliberately has
 * no `.db`, so the name-enrichment pass is skipped exactly as its guard provides.
 */
const SA: any = { market_id: 'SA', country: 'SA', operator_id: 'op-sa', currency: 'SAR', timezone: 'Asia/Riyadh', config_version: 1, source: 'header', config: {} };
const BH: any = { market_id: 'BH', country: 'BH', operator_id: 'op-bh', currency: 'BHD', timezone: 'Asia/Bahrain', config_version: 1, source: 'header', config: {} };

function matches(row: any, filter: any): boolean {
  for (const [k, v] of Object.entries<any>(filter)) {
    if (k === '$and') { if (!(v as any[]).every((f) => matches(row, f))) return false; continue; }
    if (k === '$or') { if (!(v as any[]).some((f) => matches(row, f))) return false; continue; }
    const rv = row[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v) { if (!(v.$in as any[]).map(String).includes(String(rv))) return false; continue; }
      if ('$eq' in v) { if (String(rv) !== String(v.$eq)) return false; continue; }
      if ('$ne' in v) { if (String(rv) === String(v.$ne)) return false; continue; }
      if ('$exists' in v) { if ((rv !== undefined) !== v.$exists) return false; continue; }
      return false;
    }
    if (String(rv) !== String(v)) return false;
  }
  return true;
}

function chain(rows: any[]) {
  const q: any = {
    sort: () => q, limit: () => q, select: () => q,
    lean: async () => rows,
    then: (res: any, rej: any) => Promise.resolve(rows).then(res, rej),
  };
  return q;
}

const thread = (id: string, market_id?: string) => ({
  id, patient_account_id: 'pat-1', pharmacy_account_id: 'ph-1', order_id: `ord-${id}`,
  ...(market_id ? { market_id } : {}),
});

function makeSvc() {
  const rows = [thread('th-sa', 'SA'), thread('th-bh', 'BH'), thread('th-legacy')];
  const threads: any = { find: (filter: any) => chain(rows.filter((r) => matches(r, filter))) };
  const messages: any = { findOne: () => ({ lean: async () => null }) };
  return new (PharmacyChatService as any)(threads, messages, {}, {}, {}, {});
}

const patient: any = { id: 'pat-1', role: 'patient' };

describe('PharmacyChatService.listThreads market scope (M-04)', () => {
  it('an SA request returns only the SA threads', async () => {
    const out = await runWithMarketContext(SA, () => makeSvc().listThreads(patient));
    expect(out.map((t: any) => t.id)).toEqual(['th-sa']);
  });

  it('a BH request returns only the BH threads', async () => {
    const out = await runWithMarketContext(BH, () => makeSvc().listThreads(patient));
    expect(out.map((t: any) => t.id)).toEqual(['th-bh']);
  });

  it('without a market context the list is unchanged', async () => {
    const out = await makeSvc().listThreads(patient);
    expect(out.map((t: any) => t.id).sort()).toEqual(['th-bh', 'th-legacy', 'th-sa']);
  });
});
