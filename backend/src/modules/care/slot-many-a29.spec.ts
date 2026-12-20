/**
 * A-29 (D-8): SlotService.hasSlotsTodayMany — the doctor list used to run the
 * single-doctor availability scan once per row (3 queries x page size). The
 * batched version reads the approved weekly slots, the approved leaves and
 * today's active bookings for the WHOLE page in three queries total, then
 * judges each doctor by the same slotsForDate rules through its preload
 * slice. These specs pin: (1) the result is parallel to the input, (2) the
 * three-query budget holds for a multi-doctor page, (3) leave/booked-out
 * doctors read false exactly as the single-doctor path reads them, and
 * (4) the batched verdict equals hasSlotsToday doctor by doctor.
 *
 * The clock is frozen at a Wednesday morning UTC so "today" is deterministic:
 * every doctor works 00:00-23:59, so a free doctor always has a future slot.
 */
import { SlotService } from './slot.service';

const DAY = '2026-06-10'; // a Wednesday
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00.000Z`);

const chain = (rows: any[]) => ({ select: () => ({ lean: async () => rows }) });

function makeSvc(opts: { leaves?: any[]; booked?: any[] } = {}) {
  const calls = { slotsFind: 0, leavesFind: 0, leavesFindOne: 0, apptFind: 0 };
  const leavesModel: any = {
    db: {
      collection: () => ({
        find: () => {
          calls.slotsFind++;
          return { toArray: async () => [] as any[] }; // no admin-approved weekly slots in these fixtures
        },
      }),
    },
    find: () => {
      calls.leavesFind++;
      return chain(opts.leaves || []);
    },
    // The single-doctor path chains .select().lean() off findOne, like Mongoose.
    findOne: (q: any) => {
      calls.leavesFindOne++;
      const ids: string[] = q?.provider_account_id?.$in || [];
      const row = (opts.leaves || []).find((l) => ids.includes(l.provider_account_id)) ?? null;
      return { select: () => ({ lean: async () => row }) };
    },
  };
  const apptModel: any = {
    find: (q: any) => {
      calls.apptFind++;
      const cond = q?.doctor_id;
      const rows = (opts.booked || []).filter((b) => (cond?.$in ? cond.$in.includes(b.doctor_id) : b.doctor_id === cond));
      return chain(rows);
    },
  };
  const svc = new (SlotService as any)(apptModel, leavesModel);
  return { svc, calls };
}

const doctor = (id: string, extra: any = {}) => ({
  id,
  account_id: `acc-${id}`,
  user_id: `usr-${id}`,
  consultation_modes: ['clinic'],
  working_hours: [{ day: 'all', open: '00:00', close: '23:59' }],
  ...extra,
});

/** Bookings that cover every generated slot of the day for one doctor. */
const fullyBooked = (doctorId: string) => {
  const rows: any[] = [];
  for (let h = 0; h < 24; h++) {
    for (const m of [0, 30]) {
      rows.push({ doctor_id: doctorId, slot_start: at(`${String(h).padStart(2, '0')}:${m === 0 ? '00' : '30'}`) });
    }
  }
  return rows;
};

describe('A-29 hasSlotsTodayMany', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: at('08:00') });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('answers parallel to the input: free doctor true, modeless and missing entries false', async () => {
    const { svc } = makeSvc();
    const out = await svc.hasSlotsTodayMany([doctor('free'), doctor('nomode', { consultation_modes: [] }), null]);
    expect(out).toEqual([true, false, false]);
  });

  it('reads the page in three queries total, however many doctors it holds', async () => {
    const { svc, calls } = makeSvc();
    const page = [doctor('d1'), doctor('d2'), doctor('d3'), doctor('d4')];
    const out = await svc.hasSlotsTodayMany(page);
    expect(out).toEqual([true, true, true, true]);
    expect(calls.slotsFind).toBe(1);
    expect(calls.leavesFind).toBe(1);
    expect(calls.apptFind).toBe(1);
  });

  it('a doctor on approved leave and a fully booked doctor read false; their page-mate stays true', async () => {
    const leave = { provider_account_id: 'acc-onleave', start_date: at('00:00'), end_date: new Date(`${DAY}T23:59:59.000Z`) };
    const { svc } = makeSvc({ leaves: [leave], booked: fullyBooked('booked') });
    const out = await svc.hasSlotsTodayMany([doctor('onleave'), doctor('booked'), doctor('free')]);
    expect(out).toEqual([false, false, true]);
  });

  it('matches the single-doctor hasSlotsToday verdict doctor by doctor', async () => {
    const leave = { provider_account_id: 'acc-onleave', start_date: at('00:00'), end_date: new Date(`${DAY}T23:59:59.000Z`) };
    const { svc } = makeSvc({ leaves: [leave], booked: fullyBooked('booked') });
    const docs = [doctor('free'), doctor('onleave'), doctor('booked')];
    const many = await svc.hasSlotsTodayMany(docs);
    const singles: boolean[] = [];
    for (const d of docs) singles.push(await svc.hasSlotsToday(d));
    expect(many).toEqual(singles);
    expect(many).toEqual([true, false, false]);
  });

  it('an empty page costs no queries and answers empty', async () => {
    const { svc, calls } = makeSvc();
    await expect(svc.hasSlotsTodayMany([])).resolves.toEqual([]);
    expect(calls.slotsFind + calls.leavesFind + calls.apptFind).toBe(0);
  });
});
