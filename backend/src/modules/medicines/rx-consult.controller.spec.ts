import { BadRequestException, NotFoundException } from '@nestjs/common';
import { RxConsultController, RX_CATEGORY_KEY, RX_CONSULT_KEY } from './rx-consult.controller';

/** D-10: "استشر طبيب" opens consultations filtered by the admin's category -> specialty mapping. */
function fakeConn(meds: any[], config: any = null) {
  const store: any = { config, audits: [] as any[] };
  const match = (doc: any, q: any) => q.$or.some((c: any) => Object.entries(c).every(([k, v]) => doc[k] === v));
  return {
    store,
    collection: (name: string) => {
      if (name === 'medicines') return {
        findOne: async (q: any) => meds.find((m) => match(m, q)) ?? null,
        aggregate: (pipeline: any[]) => { store.pipeline = pipeline; return { toArray: async () => [{ _id: 'Antibiotics', count: 3 }, { _id: null, count: 1 }, { _id: '', count: 1 }] }; },
      };
      if (name === 'system_configs') return {
        findOne: async (q: any) => (q.key === RX_CONSULT_KEY && store.config ? { key: RX_CONSULT_KEY, value: store.config } : null),
        updateOne: async (_q: any, u: any) => { store.config = u.$set.value; },
      };
      if (name === 'auditlogs') return { insertOne: async (d: any) => { store.audits.push(d); } };
      throw new Error(`unexpected collection ${name}`);
    },
  } as any;
}

const RX = { id: 'm1', slug: 'augmentin', category: 'medications', sub_category: 'Antibiotics', requires_prescription: true };

describe('RxConsultController', () => {
  it('without any admin mapping the answer is no specialty (never a hard-coded one)', async () => {
    const c = new RxConsultController(fakeConn([RX]));
    await expect(c.consultSpecialty('m1')).resolves.toEqual(expect.objectContaining({ specialty: null, source: null, requires_prescription: true }));
  });

  it('the category mapping wins over the default; the slug and names come from the specialty master', async () => {
    const c = new RxConsultController(fakeConn([RX], { map: { Antibiotics: 'internal_medicine' }, default: 'general_practice' }));
    const r: any = await c.consultSpecialty('augmentin');
    expect(r.source).toBe('category');
    expect(r.specialty).toEqual(expect.objectContaining({ slug: 'internal_medicine', name_ar: expect.any(String), name_en: expect.any(String) }));
  });

  it('falls back to the default specialty', async () => {
    const c = new RxConsultController(fakeConn([{ ...RX, sub_category: 'Other' }], { map: { Antibiotics: 'internal_medicine' }, default: 'general_practice' }));
    await expect(c.consultSpecialty('m1')).resolves.toEqual(expect.objectContaining({ source: 'default', specialty: expect.objectContaining({ slug: 'general_practice' }) }));
  });

  it('unknown medicine -> 404', async () => {
    await expect(new RxConsultController(fakeConn([])).consultSpecialty('nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('the admin cannot save a specialty that does not exist; a valid save is audited', async () => {
    const conn = fakeConn([RX]);
    const c = new RxConsultController(conn);
    await expect(c.setMapping({ map: { Antibiotics: 'made_up' } } as any, { id: 'adm' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.setMapping({ map: {}, default: 'nope' } as any, { id: 'adm' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.setMapping({ map: { Antibiotics: 'internal_medicine', Empty: '' }, default: 'general_practice' }, { id: 'adm', role: 'admin' }))
      .resolves.toEqual({ map: { Antibiotics: 'internal_medicine' }, default: 'general_practice' });
    expect(conn.store.audits).toHaveLength(1);
    expect(conn.store.audits[0]).toEqual(expect.objectContaining({ action: 'rx_consult_specialties_update', user_id: 'adm', role: 'admin' }));
  });

  it('the admin view lists the Rx categories to map and the specialties', async () => {
    const r: any = await new RxConsultController(fakeConn([RX])).getMapping();
    expect(r.categories).toEqual([{ key: 'Antibiotics', count: 3 }]);
    expect(r.specialties.length).toBeGreaterThan(10);
  });

  it('an Rx medicine whose sub-category is empty is listed under its category (the key the patient lookup falls back to)', async () => {
    const conn = fakeConn([RX]);
    await new RxConsultController(conn).getMapping();
    const group = conn.store.pipeline.find((st: any) => st.$group).$group;
    expect(group._id).toEqual(RX_CATEGORY_KEY);
    // The key expression, evaluated as MongoDB does for the three shapes the catalogue stores.
    const keyOf = (m: any) => (typeof m.sub_category === 'string' && m.sub_category !== '' ? m.sub_category : m.category);
    expect([keyOf({ category: 'C', sub_category: 'S' }), keyOf({ category: 'C', sub_category: '' }), keyOf({ category: 'C' })]).toEqual(['S', 'C', 'C']);
  });
});

/**
 * F-B2-4: the @Public lookup must apply the public-catalogue gate (not-deleted +
 * public-eligibility + medical-review approved), like every other public medicines
 * read. The fake above only evaluates $or; this one evaluates the whole filter the
 * way MongoDB would, so a non-public record must answer 404 — no existence oracle.
 */
describe('RxConsultController public gate (F-B2-4)', () => {
  const matches = (doc: any, q: any): boolean => Object.entries(q).every(([k, v]: [string, any]) => {
    if (k === '$or') return v.some((c: any) => matches(doc, c));
    if (v && typeof v === 'object' && '$ne' in v) return doc[k] !== v.$ne;
    if (v && typeof v === 'object' && '$in' in v) return v.$in.includes(doc[k]);
    return doc[k] === v;
  });
  const strictConn = (meds: any[]) => ({
    collection: (name: string) => {
      if (name === 'medicines') return { findOne: async (q: any) => meds.find((m) => matches(m, q)) ?? null };
      if (name === 'system_configs') return { findOne: async () => null };
      throw new Error(`unexpected collection ${name}`);
    },
  }) as any;
  const PUBLIC_RX = { ...RX, is_deleted: false, public_eligibility: true, medical_review_status: 'approved' };

  it('a public, approved Rx medicine still resolves', async () => {
    const c = new RxConsultController(strictConn([PUBLIC_RX]));
    await expect(c.consultSpecialty('m1')).resolves.toEqual(expect.objectContaining({ medicine_id: 'm1', requires_prescription: true }));
  });

  it('a non-public-eligible medicine is a 404, not an oracle', async () => {
    const c = new RxConsultController(strictConn([{ ...PUBLIC_RX, public_eligibility: false }]));
    await expect(c.consultSpecialty('m1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('an unapproved medicine is a 404', async () => {
    const c = new RxConsultController(strictConn([{ ...PUBLIC_RX, medical_review_status: 'pending' }]));
    await expect(c.consultSpecialty('augmentin')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a soft-deleted medicine is a 404', async () => {
    const c = new RxConsultController(strictConn([{ ...PUBLIC_RX, is_deleted: true }]));
    await expect(c.consultSpecialty('m1')).rejects.toBeInstanceOf(NotFoundException);
  });
});
