import * as fs from 'fs';
import * as path from 'path';
import { MARKET_BACKFILL_COLLECTIONS } from './market-backfill';

// SEC-3 ratchet: a raw collection().insertOne bypasses the Mongoose market-stamping plugin, so a row born
// without market_id vanishes from market-scoped reads (the scoped-read-empty defect). Every literal raw
// insert into a market-scoped collection must stamp at the insert site: stampMarketFields, an explicit
// market_id inherited from its parent row, or the EG-8 account helpers creationMarketStamp /
// preservedOrCreationStamp (account-market-stamp.ts — both delegate to stampMarketFields, preserving an
// existing stamp; hospital staff sub-accounts are born through them).
describe('raw inserts into market-scoped collections are market-stamped (SEC-3)', () => {
  const scoped = new Set(MARKET_BACKFILL_COLLECTIONS);
  const srcRoot = path.join(__dirname, '..', '..');

  function* walk(dir: string): Generator<string> {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) yield* walk(f);
      else if (f.endsWith('.ts') && !f.endsWith('.spec.ts')) yield f;
    }
  }

  it('no unstamped literal raw insert into a scoped collection', () => {
    const offenders: string[] = [];
    for (const file of walk(srcRoot)) {
      const lines = fs.readFileSync(file, 'utf8').split('\n');
      lines.forEach((line, i) => {
        const m = line.match(/collection\('([a-z_]+)'\)\.insertOne\(/);
        if (!m || !scoped.has(m[1])) return;
        const window = lines.slice(i, i + 25).join('\n');
        if (!window.includes('stampMarketFields') && !window.includes('market_id')
          && !window.includes('creationMarketStamp') && !window.includes('preservedOrCreationStamp')) {
          offenders.push(`${path.relative(srcRoot, file)}:${i + 1} ${m[1]}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
