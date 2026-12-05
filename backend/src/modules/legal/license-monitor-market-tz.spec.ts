import { LegalEnterpriseService } from './legal-enterprise.service';
import { isLicenceLapsed, licenceDaysLeft, licenceLapseInstant } from '../../common/provider-licence';

/**
 * FP-A-53: the licence monitor counts licence days in each PROFILE's own market zone (the profile's
 * market_id stamp, resolved through MarketsService), not in the deployment's MARKET_TIMEZONE.
 * Fixture geometry: a licence expiring on the calendar day 2026-01-10 (stored as midnight UTC) lapses
 * at the start of 2026-01-11 in the holder's zone — 21:00Z in Asia/Riyadh (UTC+3), 22:00Z in
 * Africa/Cairo (UTC+2, standard time). At 21:30Z the Riyadh-counted licence is already lapsed while
 * the Cairo-counted one still has its last day. (Bahrain shares Riyadh's offset, so the discriminating
 * fixture zone is Cairo's; the mechanism is zone-generic.)
 * The discriminating date is in January on purpose: Egypt restored daylight saving in 2023, so from
 * the last Friday of April to the last Friday of October Cairo is UTC+3 — the same offset as Riyadh —
 * and no June instant can separate the two zones. June is pinned separately below for exactly that:
 * the DST-correct Cairo lapse instant for 2026-06-10 is 21:00Z, not 22:00Z (owner ruling 2026-12-05:
 * the fixture's original UTC+2-in-June expectation was wrong; tzdata is right).
 */
describe('FP-A-53 licence-day counting per profile market zone', () => {
  const EXPIRY = '2026-01-10T00:00:00.000Z';
  const NOW = Date.parse('2026-01-10T21:30:00.000Z');
  const savedTz = process.env.MARKET_TIMEZONE;
  beforeAll(() => { process.env.MARKET_TIMEZONE = 'Asia/Riyadh'; });
  afterAll(() => { if (savedTz === undefined) delete process.env.MARKET_TIMEZONE; else process.env.MARKET_TIMEZONE = savedTz; });

  it('the lapse instant is the start of the next day in the given zone; no zone = the deployment zone', () => {
    expect(licenceLapseInstant(EXPIRY, 'Asia/Riyadh')?.toISOString()).toBe('2026-01-10T21:00:00.000Z');
    expect(licenceLapseInstant(EXPIRY, 'Africa/Cairo')?.toISOString()).toBe('2026-01-10T22:00:00.000Z');
    expect(licenceLapseInstant(EXPIRY)?.toISOString()).toBe('2026-01-10T21:00:00.000Z');
    expect(isLicenceLapsed(EXPIRY, NOW, 'Asia/Riyadh')).toBe(true);
    expect(isLicenceLapsed(EXPIRY, NOW, 'Africa/Cairo')).toBe(false);
    expect(licenceDaysLeft(EXPIRY, NOW, 'Africa/Cairo')).toBe(1);
    // June: Cairo is on daylight time (UTC+3, Fri 24 Apr → Fri 30 Oct 2026), so the same calendar
    // day lapses at the Riyadh instant — the DST path must NOT fall back to the standard +2 offset.
    expect(licenceLapseInstant('2026-06-10T00:00:00.000Z', 'Africa/Cairo')?.toISOString()).toBe('2026-06-10T21:00:00.000Z');
  });

  const run = async (profile: any, markets: any) => {
    const updates: any[] = [];
    const notes: any[] = [];
    const profiles = { find: () => ({ async *[Symbol.asyncIterator]() { yield profile; } }), updateOne: async (_q: any, u: any) => { updates.push(u.$set); } };
    const notifications = { insertOne: async (d: any) => { notes.push(d); } };
    const accounts = { findOne: async () => ({ id: 'acc-1', status: 'approved' }), updateOne: async () => ({ modifiedCount: 1 }) };
    const svc: any = Object.create(LegalEnterpriseService.prototype);
    svc.conn = { collection: (n: string) => (n === 'provider_profiles' ? profiles : n === 'provider_accounts' ? accounts : notifications) };
    svc.logger = { warn: jest.fn(), error: jest.fn() };
    svc.events = { emit: jest.fn() };
    if (markets !== 'absent') svc.markets = markets;
    const spy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    try { await svc.licenseMonitor(); } finally { spy.mockRestore(); }
    return { updates, notes };
  };
  const cairoMarkets = { getConfig: async (id: string) => ({ market_id: id, version: 1, config: { timezone: 'Africa/Cairo' } }) };

  it('a profile stamped with a +2 market is NOT suspended at 21:30Z — it gets its last-day warning instead', async () => {
    const r = await run({ _id: 1, id: 'p1', user_id: 'u1', market_id: 'eg-test', license_expiry_date: new Date(EXPIRY) }, cairoMarkets);
    expect(r.updates.some((u) => u.status === 'suspended')).toBe(false);
    expect(r.notes).toHaveLength(1);
    expect(r.updates[0]).toMatchObject({ license_warn_1d: true });
  });

  it('the same expiry with no market stamp is counted in the deployment zone and IS suspended', async () => {
    const r = await run({ _id: 1, id: 'p1', user_id: 'u1', license_expiry_date: new Date(EXPIRY) }, cairoMarkets);
    expect(r.updates[0]).toMatchObject({ status: 'suspended', suspended_reason: 'license_expired' });
  });

  it('with no markets service wired, a stamped profile falls back to the deployment zone (pre-A-53 behaviour)', async () => {
    const r = await run({ _id: 1, id: 'p1', user_id: 'u1', market_id: 'eg-test', license_expiry_date: new Date(EXPIRY) }, 'absent');
    expect(r.updates[0]).toMatchObject({ status: 'suspended', suspended_reason: 'license_expired' });
  });

  it('an unknown market (config read throws) also falls back to the deployment zone', async () => {
    const broken = { getConfig: async () => { throw new Error('market_config_not_found'); } };
    const r = await run({ _id: 1, id: 'p1', user_id: 'u1', market_id: 'zz-unknown', license_expiry_date: new Date(EXPIRY) }, broken);
    expect(r.updates[0]).toMatchObject({ status: 'suspended', suspended_reason: 'license_expired' });
  });
});
