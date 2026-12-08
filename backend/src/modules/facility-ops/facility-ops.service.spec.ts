import { Test, TestingModule } from '@nestjs/testing';
import { getModelToken, getConnectionToken } from '@nestjs/mongoose';
import { BedsService, ShiftsService, SurgeriesService } from './facility-ops.module';
import { BadRequestException, NotFoundException } from '@nestjs/common';

describe('FacilityOps Services', () => {
  let bedsSvc: BedsService;
  let shiftsSvc: ShiftsService;
  let surgeriesSvc: SurgeriesService;

  const mockUsersFindOne = jest.fn().mockResolvedValue({ _id: 'u1' });
  const mockModel = {
    find: jest.fn().mockReturnThis(),
    findOne: jest.fn(),
    create: jest.fn(),
    updateOne: jest.fn(),
    updateMany: jest.fn(),
    countDocuments: jest.fn(),
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    lean: jest.fn(),
    // Mongoose models expose .db in production; bookSurgery's patient/surgeon
    // existence checks (F-EH-11) read users through it.
    db: { collection: jest.fn(() => ({ findOne: mockUsersFindOne })) },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BedsService,
        ShiftsService,
        SurgeriesService,
        { provide: getModelToken('Ward'), useValue: mockModel },
        { provide: getModelToken('Bed'), useValue: mockModel },
        { provide: getModelToken('Admission'), useValue: mockModel },
        { provide: getModelToken('Shift'), useValue: mockModel },
        { provide: getModelToken('Attendance'), useValue: mockModel },
        { provide: getModelToken('SurgeryBooking'), useValue: mockModel },
        // Services inject the raw mongoose connection for cross-collection
        // lookups — the spec never provided it (DI resolution failure).
        { provide: getConnectionToken(), useValue: { db: { collection: jest.fn() } } },
      ],
    }).compile();

    bedsSvc = module.get<BedsService>(BedsService);
    shiftsSvc = module.get<ShiftsService>(ShiftsService);
    surgeriesSvc = module.get<SurgeriesService>(SurgeriesService);
  });

  it('should be defined', () => {
    expect(bedsSvc).toBeDefined();
    expect(shiftsSvc).toBeDefined();
    expect(surgeriesSvc).toBeDefined();
  });

  describe('BedsService', () => {
    it('admitPatient should throw if bed occupied', async () => {
      mockModel.findOne.mockResolvedValueOnce({ id: 'bed1', status: 'occupied' });
      await expect(bedsSvc.admitPatient('fac1', 'p1', 'bed1')).rejects.toThrow(BadRequestException);
    });

    it('dischargePatient should throw if admission discharged', async () => {
      mockModel.findOne.mockResolvedValueOnce({ id: 'adm1', status: 'discharged' });
      await expect(bedsSvc.dischargePatient('fac1', 'adm1')).rejects.toThrow(BadRequestException);
    });
  });

  describe('ShiftsService', () => {
    it('requestSubstitute should mark shift substitute', async () => {
      mockModel.findOne.mockResolvedValueOnce({ id: 'shift1', facility_id: 'fac1' });
      const res = await shiftsSvc.requestSubstitute('fac1', 'shift1');
      expect(res.ok).toBe(true);
    });
  });

  describe('SurgeriesService', () => {
    it('bookSurgery should book if no conflict', async () => {
      mockModel.find.mockResolvedValueOnce([]);
      mockModel.create.mockResolvedValueOnce({ id: 'surg1' });
      const res = await surgeriesSvc.bookSurgery('fac1', {
        patient_id: 'p1', primary_surgeon_id: 'd1', ot_room_number: 'OT-1',
        scheduled_at: new Date(Date.now() + 3600_000), duration_mins: 60
      });
      expect(res).toBeDefined();
    });

    it('F-EH-11: bookSurgery rejects when a NON-first candidate overlaps (the old findOne check missed it)', async () => {
      const start = new Date(Date.now() + 3600_000);
      mockModel.find.mockResolvedValueOnce([
        // first candidate ends before the new start — no overlap
        { scheduled_at: new Date(start.getTime() - 7200_000), duration_mins: 60 },
        // second candidate overlaps the new window
        { scheduled_at: new Date(start.getTime() + 1800_000), duration_mins: 60 },
      ]);
      await expect(surgeriesSvc.bookSurgery('fac1', {
        patient_id: 'p1', primary_surgeon_id: 'd1', ot_room_number: 'OT-1',
        scheduled_at: start, duration_mins: 60
      })).rejects.toThrow(BadRequestException);
    });

    it('F-EH-11: bookSurgery 404s an unknown patient', async () => {
      mockUsersFindOne.mockResolvedValueOnce(null);
      await expect(surgeriesSvc.bookSurgery('fac1', {
        patient_id: 'ghost', primary_surgeon_id: 'd1', ot_room_number: 'OT-1',
        scheduled_at: new Date(Date.now() + 3600_000), duration_mins: 60
      })).rejects.toThrow(NotFoundException);
    });

    it('F-EH-11: bookSurgery accepts a surgeon named by their HospitalStaff record id', async () => {
      // The facility flow names the surgeon by the staff record POST
      // /hospital/staff returned (its _id), not by the login user's id: the
      // users-by-id lookup misses, the staff record resolves, and its linked
      // user exists — so the booking proceeds.
      const staffId = '665f1f2e8f4b3a2c1d0e9a01';
      const usersFindOne = jest.fn()
        .mockResolvedValueOnce({ _id: 'u1' }) // patient
        .mockResolvedValueOnce(null) // surgeon by login id — miss
        .mockResolvedValueOnce({ _id: 'u2' }); // surgeon via the staff record's user_id
      const staffFindOne = jest.fn().mockResolvedValue({ _id: staffId, user_id: 'u2' });
      (mockModel.db.collection as any).mockImplementation((name: string) => ({ findOne: name === 'users' ? usersFindOne : staffFindOne }));
      mockModel.find.mockResolvedValueOnce([]);
      mockModel.create.mockResolvedValueOnce({ id: 'surg2' });
      try {
        const res = await surgeriesSvc.bookSurgery('fac1', {
          patient_id: 'p1', primary_surgeon_id: staffId, ot_room_number: 'OT-1',
          scheduled_at: new Date(Date.now() + 3600_000), duration_mins: 60
        });
        expect(res).toBeDefined();
        expect(staffFindOne).toHaveBeenCalled();
      } finally {
        (mockModel.db.collection as any).mockImplementation(() => ({ findOne: mockUsersFindOne }));
      }
    });

    it('F-EH-11: bookSurgery 404s a surgeon id that is neither a user nor a staff record', async () => {
      const usersFindOne = jest.fn()
        .mockResolvedValueOnce({ _id: 'u1' }) // patient
        .mockResolvedValue(null); // surgeon by login id — miss
      const staffFindOne = jest.fn().mockResolvedValue(null); // no such staff record
      (mockModel.db.collection as any).mockImplementation((name: string) => ({ findOne: name === 'users' ? usersFindOne : staffFindOne }));
      try {
        await expect(surgeriesSvc.bookSurgery('fac1', {
          patient_id: 'p1', primary_surgeon_id: '665f1f2e8f4b3a2c1d0e9a99', ot_room_number: 'OT-1',
          scheduled_at: new Date(Date.now() + 3600_000), duration_mins: 60
        })).rejects.toThrow(NotFoundException);
      } finally {
        (mockModel.db.collection as any).mockImplementation(() => ({ findOne: mockUsersFindOne }));
      }
    });

    it('F-EH-11: bookSurgery rejects a non-positive duration', async () => {
      await expect(surgeriesSvc.bookSurgery('fac1', {
        patient_id: 'p1', primary_surgeon_id: 'd1', ot_room_number: 'OT-1',
        scheduled_at: new Date(Date.now() + 3600_000), duration_mins: 0
      })).rejects.toThrow(BadRequestException);
    });
  });

  describe('ShiftsService updateShift (F-EH-6)', () => {
    it('rejects a malformed start_time the create path would refuse', async () => {
      mockModel.findOne.mockResolvedValueOnce({ id: 'shift1', facility_id: 'fac1', user_id: 'u1' });
      await expect(shiftsSvc.updateShift('fac1', 'shift1', { start_time: '8am' } as any)).rejects.toThrow(BadRequestException);
    });

    it('rejects an invalid day_of_week', async () => {
      mockModel.findOne.mockResolvedValueOnce({ id: 'shift1', facility_id: 'fac1', user_id: 'u1' });
      await expect(shiftsSvc.updateShift('fac1', 'shift1', { day_of_week: 'Funday' } as any)).rejects.toThrow(BadRequestException);
    });
  });
});
