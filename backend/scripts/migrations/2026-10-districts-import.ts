/**
 * Districts (أحياء) for every city: name_ar, name_en, city, a centroid point and the SOURCE of each row (owner item, 2026-10-25).
 * The seed has 797 districts under 125 cities and NO coordinates on any row (cities included), so a map point cannot be matched
 * to a district. This fills them from an extract file; it never invents a name or a point.
 *
 * Input (`--file=<path>`, JSON): { "cities": [{ "code", "lat", "lng", "source" }], "districts": [{ "city_code", "name_ar", "name_en", "lat", "lng", "source", "source_url"? }] }.
 * Produce it with the official list first (Saudi National Address / SPL, or the data.gov.sa / GASTAT district datasets) and fill the
 * gaps from OpenStreetMap with `node tools/geo/fetch-osm-districts.mjs` (place=suburb|neighbourhood). `source` is kept on every row.
 *
 * - A district that already exists under the city (same name after normalisation, ar or en) only gets its centroid and source, and only
 *   while it has no coordinates: a stored point is never overwritten (an admin edit stays).
 * - A district not in the database is inserted under the next free code `<city>-NNN` (ar and en names only, no ur/hi/bn/tl).
 * - Dry-run default: prints counts per city (existing, extract, matched, new, rejected). `--apply` writes. Idempotent.
 * - `--offline-seed` dry-runs with NO database at all: the extract is planned against the central Saudi
 *   seed (5 regions / 125 cities / 797 districts), so the 159 new cities / 3,010 OSM districts of the
 *   packaged extract can be measured before any environment is touched. It is an estimate — a live DB
 *   may already carry some rows — and it refuses `--apply`.
 * - New cities (extract.new_cities) are inserted before their districts, insert-only like everything
 *   else; a district never lands under a city that does not exist.
 * - ODbL: every inserted/filled row keeps its per-row `source` (osm:node/way/relation id); attribution
 *   is served at GET /locations/attribution and the extract stays a separately-sourced layer.
 * - NODE_ENV=production is refused unless CONFIRM_DISTRICTS_IMPORT=yes (the production run belongs to the catalogue-apply ops task).
 *
 * Run: MONGODB_URI=... DB_NAME=... npx ts-node --transpile-only scripts/migrations/2026-10-districts-import.ts --file=districts.json [--apply]
 *      npx ts-node --transpile-only scripts/migrations/2026-10-districts-import.ts --file=src/modules/location/data/districts-extract.v1.json --offline-seed
 */
import * as fs from 'fs';
import { connect, connection } from 'mongoose';

export { normalizeDistrictName, planImport } from '../../src/modules/location/districts-plan';
export type { ExistingRow, Extract, ExtractCity, ExtractDistrict, Plan, CityCounts } from '../../src/modules/location/districts-plan';
import { planImport, type ExistingRow, type Extract } from '../../src/modules/location/districts-plan';
import { SAUDI_LOCATIONS_SEED } from '../../src/modules/location/seeds/saudi-locations.data';

async function main() {
  const file = (process.argv.find((a) => a.startsWith('--file=')) || '').slice(7);
  const apply = process.argv.includes('--apply');
  const offlineSeed = process.argv.includes('--offline-seed');
  if (!file) throw new Error('--file=<extract.json> is required');
  if (offlineSeed && apply) throw new Error('refused: --offline-seed is a no-database dry-run and cannot --apply');
  if (!offlineSeed && !process.env.MONGODB_URI) throw new Error('MONGODB_URI_required');
  if (process.env.NODE_ENV === 'production' && process.env.CONFIRM_DISTRICTS_IMPORT !== 'yes') throw new Error('refused: NODE_ENV=production needs CONFIRM_DISTRICTS_IMPORT=yes');
  const extract: Extract = JSON.parse(fs.readFileSync(file, 'utf8'));
  let col: ReturnType<NonNullable<typeof connection.db>['collection']> | null = null;
  let existing: ExistingRow[];
  if (offlineSeed) {
    existing = SAUDI_LOCATIONS_SEED.map((l) => ({
      code: l.code, name_ar: l.name_ar, name_en: l.name_en, type: l.type,
      parent_code: l.parent_code ?? null, coordinates: l.coordinates ?? null,
    }));
  } else {
    await connect(process.env.MONGODB_URI!, process.env.DB_NAME ? { dbName: process.env.DB_NAME } : {});
    col = connection.db!.collection('locations');
    existing = (await col.find({ type: { $in: ['region', 'city', 'district'] } }, { projection: { _id: 0, code: 1, name_ar: 1, name_en: 1, type: 1, parent_code: 1, coordinates: 1 } }).toArray()) as unknown as ExistingRow[];
  }
  const plan = planImport(existing, extract);
  const totals = plan.perCity.reduce((t, c) => ({ existing: t.existing + c.existing, extract: t.extract + c.extract, matched: t.matched + c.matched, centroid_fills: t.centroid_fills + c.centroid_fills, new: t.new + c.new, rejected: t.rejected + c.rejected }), { existing: 0, extract: 0, matched: 0, centroid_fills: 0, new: 0, rejected: 0 });
  console.log(JSON.stringify({ mode: offlineSeed ? 'offline-seed-dry-run' : apply ? 'apply' : 'dry-run', totals, new_cities: plan.newCities.length, city_centroids_to_fill: plan.cityFills.length, rejected: plan.rejected.slice(0, 50), per_city: plan.perCity }));
  if (!apply || !col) return;
  const now = new Date();
  // New cities first, so no district is inserted under a missing parent.
  for (const n of plan.newCities) {
    await col.updateOne({ code: n.code }, { $setOnInsert: { code: n.code, name_ar: n.name_ar, name_en: n.name_en, type: 'city', parent_code: n.region_code, aliases: [], coordinates: { lat: n.lat, lng: n.lng }, coverage: { pharmacy_delivery: true, home_healthcare: true, lab_collection: true }, is_active: true, source: n.source, source_verified_at: now, createdAt: now, updatedAt: now } }, { upsert: true });
  }
  for (const c of plan.cityFills) await col.updateOne({ code: c.code, type: 'city', 'coordinates.lat': { $exists: false } }, { $set: { coordinates: { lat: c.lat, lng: c.lng }, source: c.source, source_verified_at: now } });
  for (const f of plan.fills) await col.updateOne({ code: f.code, type: 'district', 'coordinates.lat': { $exists: false } }, { $set: { coordinates: { lat: f.lat, lng: f.lng }, source: f.source, source_verified_at: now } });
  for (const i of plan.inserts) {
    await col.updateOne({ code: i.code }, { $setOnInsert: { code: i.code, name_ar: i.name_ar, name_en: i.name_en, type: 'district', parent_code: i.city_code, aliases: [], coordinates: { lat: i.lat, lng: i.lng }, coverage: { pharmacy_delivery: true, home_healthcare: true, lab_collection: true }, is_active: true, source: i.source, source_verified_at: now, createdAt: now, updatedAt: now } }, { upsert: true });
  }
}

if (require.main === module) {
  main()
    .then(() => connection.close())
    .catch(async (e) => {
      console.error(e?.message || e);
      await connection.close().catch(() => undefined);
      process.exit(1);
    });
}
