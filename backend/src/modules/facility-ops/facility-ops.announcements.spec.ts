import { FacilityCommsController } from './facility-ops.module';
import { BadRequestException } from '@nestjs/common';

/**
 * FAC-13: creating a facility announcement must also deliver it to the facility's staff —
 * previously the announcement was written to facility_announcements, a collection whose only
 * reader was the announcements screen itself, so staff never saw announcements anywhere.
 */
describe('FacilityCommsController.createAnnouncement (FAC-13 fan-out)', () => {
  const insertedAnnouncements: any[] = [];
  const insertedNotifications: any[] = [];
  let staffRows: any[] = [];

  const conn: any = {
    db: {
      collection: (name: string) => {
        if (name === 'facility_announcements') {
          return { insertOne: async (doc: any) => { insertedAnnouncements.push(doc); return { insertedId: 'x' }; } };
        }
        if (name === 'provider_accounts') {
          return { find: () => ({ project: () => ({ toArray: async () => staffRows }) }) };
        }
        if (name === 'provider_notifications') {
          return { insertMany: async (docs: any[]) => { insertedNotifications.push(...docs); return { insertedCount: docs.length }; } };
        }
        throw new Error('unexpected collection ' + name);
      },
    },
  };

  const sender = { id: 'boss-user', parent_provider_account_id: 'fac-1', full_name: 'Manager' };

  beforeEach(() => {
    insertedAnnouncements.length = 0;
    insertedNotifications.length = 0;
    staffRows = [];
  });

  it('stores the announcement and notifies every staff account except the sender', async () => {
    staffRows = [
      { id: 'acc-1', user_id: 'user-1' },
      { id: 'acc-2', user_id: 'user-2' },
      { id: 'acc-boss', user_id: 'boss-user' }, // the sender's own account row
      { id: 'acc-3' }, // no user_id — falls back to the account id
    ];
    const ctrl = new FacilityCommsController(conn);
    const res: any = await ctrl.createAnnouncement(sender, { text: 'Ward B closed Friday' } as any);

    expect(insertedAnnouncements).toHaveLength(1);
    expect(res.notified).toBe(3);
    expect(insertedNotifications.map((n) => n.provider_account_id).sort()).toEqual(['acc-3', 'user-1', 'user-2']);
    for (const n of insertedNotifications) {
      expect(n.type).toBe('admin_message');
      expect(n.body_ar).toBe('Ward B closed Friday');
      expect(n.body_en).toBe('Ward B closed Friday');
      expect(n.related_id).toBe(res.id);
      expect(n.related_type).toBe('announcement');
      expect(n.read).toBe(false);
    }
  });

  it('still stores the announcement when the facility has no staff accounts', async () => {
    staffRows = [];
    const ctrl = new FacilityCommsController(conn);
    const res: any = await ctrl.createAnnouncement(sender, { text: 'Hello' } as any);
    expect(insertedAnnouncements).toHaveLength(1);
    expect(res.notified).toBe(0);
    expect(insertedNotifications).toHaveLength(0);
  });

  it('rejects empty text', async () => {
    const ctrl = new FacilityCommsController(conn);
    await expect(ctrl.createAnnouncement(sender, { text: '   ' } as any)).rejects.toThrow(BadRequestException);
  });
});
