import { InstantConsultationService } from './instant-consultation.service';
import { runWithMarketContext } from '../markets/market-context';

// Owner 2026-12-11 ("استشر الآن"): available-now list + patient chooses the doctor (no auto-assign),
// only licensed/approved + online doctors of the patient's own market, telehealth consent before create.

type Row = Record<string, any>;
function match(row: Row, filter: Row): boolean {
  return Object.entries(filter).every(([k, v]) => {
    if (k === '$or') return (v as Row[]).some((f) => match(row, f));
    const cell = row[k];
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('$in' in v) return (v.$in as unknown[]).includes(cell);
      if ('$ne' in v) return cell !== v.$ne;
      if ('$gt' in v) return cell > v.$gt;
      if ('$lte' in v) return cell <= v.$lte;
      if ('$exists' in v) return (cell !== undefined) === v.$exists;
      if ('$regex' in v) return new RegExp(v.$regex as string).test(String(cell ?? ''));
      return false;
    }
    return cell === v;
  });
}
class FakeCollection {
  rows: Row[] = [];
  constructor(rows: Row[] = []) { this.rows = rows; }
  find(filter: Row = {}) {
    const found = this.rows.filter((r) => match(r, filter));
    return { sort: () => ({ toArray: async () => found }), toArray: async () => found };
  }
  async findOne(filter: Row) { return this.rows.find((r) => match(r, filter)) ?? null; }
  async insertOne(doc: Row) { this.rows.push(doc); return { insertedId: doc.id }; }
  async updateOne(filter: Row, update: Row, opts?: Row) {
    const row = this.rows.find((r) => match(r, filter));
    if (!row) {
      if (opts?.upsert) { const doc = { ...filter, ...(update.$setOnInsert ?? {}), ...(update.$set ?? {}) }; this.rows.push(doc); return { matchedCount: 0, upsertedCount: 1 }; }
      return { matchedCount: 0 };
    }
    Object.assign(row, update.$set ?? {});
    for (const [k, v] of Object.entries(update.$addToSet ?? {})) { row[k] = [...new Set([...(row[k] ?? []), v])]; }
    return { matchedCount: 1 };
  }
  async updateMany(filter: Row, update: Row) {
    let n = 0;
    for (const row of this.rows) if (match(row, filter)) { Object.assign(row, update.$set ?? {}); n++; }
    return { matchedCount: n };
  }
  async createIndex() { return 'idx'; }
}
function fakeConn(seed: Record<string, Row[]>) {
  const cols = new Map<string, FakeCollection>();
  return {
    collection(name: string) {
      if (!cols.has(name)) cols.set(name, new FakeCollection(seed[name] ?? []));
      return cols.get(name)!;
    },
    cols,
  };
}
const doctor = (id: string, extra: Row = {}): Row => ({
  id, type: 'doctor', specialty: 'cardiology', status: 'active', public_eligibility: true,
  medical_review_status: 'approved', license_verified: true, price_video: 200, price_audio: 120,
  name_ar: `د. ${id}`, name_en: `Dr ${id}`, rating_avg: 4.5, rating_count: 10, ...extra,
});
const inMarket = (market_id: string, fn: () => Promise<any>) =>
  runWithMarketContext({ market_id, country: market_id, operator_id: 'op', currency: market_id === 'EG' ? 'EGP' : 'SAR', timezone: market_id === 'EG' ? 'Africa/Cairo' : 'Asia/Riyadh', config_version: 1, source: 'header', config: {} as never }, fn);

function setup(extraSeed: Record<string, Row[]> = {}) {
  const conn = fakeConn({
    provider_profiles: [
      doctor('sa-ok', { market_id: 'SA' }),
      doctor('sa-legacy', {}), // unstamped legacy = launch market only
      doctor('eg-ok', { market_id: 'EG' }),
      doctor('sa-unapproved', { market_id: 'SA', medical_review_status: 'pending' }),
      doctor('sa-unlicensed', { market_id: 'SA', license_verified: false }),
      doctor('sa-lapsed', { market_id: 'SA', license_expiry_date: new Date(Date.now() - 3 * 86_400_000) }),
      doctor('sa-offline', { market_id: 'SA' }),
      doctor('sa-other-spec', { market_id: 'SA', specialty: 'dermatology' }),
    ],
    doctor_instant_availability: ['sa-ok', 'sa-legacy', 'eg-ok', 'sa-unapproved', 'sa-unlicensed', 'sa-lapsed', 'sa-other-spec']
      .map((doctor_id) => ({ doctor_id, online: true })),
    ...extraSeed,
  });
  return { conn, svc: new InstantConsultationService(conn as never) };
}

describe('instant available-now (owner 2026-12-11)', () => {
  it('SA list: only licensed/approved online SA (+legacy) doctors of the specialty', async () => {
    const { svc } = setup();
    const r = await inMarket('SA', () => svc.availableNow('cardiology', 'video'));
    expect(r.market_id).toBe('SA');
    expect(r.doctors.map((d: Row) => d.doctor_id).sort()).toEqual(['sa-legacy', 'sa-ok']);
    expect(r.doctors[0]).toMatchObject({ available: true, price: 200, currency: 'SAR' });
  });

  it('EG list: Egypt doctors only — no SA or unstamped leak; honest empty for other specialty', async () => {
    const { svc } = setup();
    const r = await inMarket('EG', () => svc.availableNow('cardiology', 'audio'));
    expect(r.doctors.map((d: Row) => d.doctor_id)).toEqual(['eg-ok']);
    expect(r.doctors[0]).toMatchObject({ price: 120, currency: 'EGP' });
    const empty = await inMarket('EG', () => svc.availableNow('dermatology', 'video'));
    expect(empty.doctors).toEqual([]);
  });

  it('chosen doctor: only that doctor is notified, no auto-assign', async () => {
    const { conn, svc } = setup();
    const r = await inMarket('SA', () => svc.create({ id: 'pat-1' }, { specialty: 'cardiology', mode: 'video', doctor_id: 'sa-ok', refund_policy_accepted: true }));
    expect(r).toMatchObject({ status: 'broadcasting', doctors_notified: 1, chosen_doctor_id: 'sa-ok', payment_status: 'not_charged' });
    const doc = conn.cols.get('instant_consultations')!.rows[0];
    expect(doc.notified_doctor_ids).toEqual(['sa-ok']);
    expect(doc.market_id).toBe('SA');
  });

  it('chosen doctor offline / unapproved / other-market is refused, never substituted', async () => {
    for (const doctor_id of ['sa-offline', 'sa-unapproved', 'eg-ok']) {
      const { svc } = setup();
      await expect(inMarket('SA', () => svc.create({ id: 'pat-2' }, { specialty: 'cardiology', mode: 'video', doctor_id, refund_policy_accepted: true })))
        .rejects.toThrow('instant_doctor_unavailable');
    }
  });

  it('telehealth consent gate: refused before create when consent not accepted', async () => {
    const { conn, svc } = setup({
      legal_policies: [{ key: 'telehealth_consent', version: '1.0', requires_acceptance: true }],
      legal_acceptances: [],
    });
    await expect(inMarket('SA', () => svc.create({ id: 'pat-3' }, { specialty: 'cardiology', mode: 'video', doctor_id: 'sa-ok', refund_policy_accepted: true })))
      .rejects.toThrow('telehealth_consent_required');
    expect(conn.cols.get('instant_consultations')?.rows ?? []).toEqual([]);
    // after acceptance the same request goes through
    conn.collection('legal_acceptances').rows.push({ user_id: 'pat-3', policy_key: 'telehealth_consent', version: '1.0' });
    const r = await inMarket('SA', () => svc.create({ id: 'pat-3' }, { specialty: 'cardiology', mode: 'video', doctor_id: 'sa-ok', refund_policy_accepted: true }));
    expect(r.status).toBe('broadcasting');
  });

  it('unapproved doctor cannot present as available', async () => {
    const { svc } = setup();
    await expect(inMarket('SA', () => svc.setAvailability({ id: 'sa-unapproved' }, true))).rejects.toThrow('doctor_not_approved');
    await expect(inMarket('SA', () => svc.setAvailability({ id: 'eg-ok' }, true))).rejects.toThrow('doctor_not_approved');
    await expect(inMarket('EG', () => svc.setAvailability({ id: 'eg-ok' }, true))).resolves.toEqual({ available: true });
  });
});
