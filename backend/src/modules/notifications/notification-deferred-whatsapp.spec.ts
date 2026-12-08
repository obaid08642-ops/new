import { BadGatewayException } from '@nestjs/common';
import { NotificationsService } from './notifications.service';

// B5-M13: quiet-hours DEFERRED notifications were never re-delivered — deliverById marked the
// row and returned, and the queue job that invoked it had already completed.
// B5-M14: WhatsApp recorded SENT when the channel was unconfigured or the provider failed.
// (Delivery preferences and template text have their own specs; they are stubbed at their seams.)
function svc() {
  const s = Object.create(NotificationsService.prototype) as any;
  s.logger = { debug: jest.fn(), warn: jest.fn(), error: jest.fn(), log: jest.fn() };
  return s as NotificationsService & any;
}

describe('flushDeferredNotifications (B5-M13)', () => {
  it('re-delivers every DEFERRED row, oldest first, and one failure does not stop the rest', async () => {
    const s = svc();
    const rows = [{ id: 'n1' }, { id: 'n2' }, { id: 'n3' }];
    const findArgs: any[] = [];
    s.model = {
      find: jest.fn((q: any) => {
        findArgs.push(q);
        return { sort: () => ({ limit: () => Promise.resolve(rows) }) };
      }),
    };
    const delivered: string[] = [];
    s.deliverById = jest.fn(async (id: string) => {
      delivered.push(id);
      if (id === 'n2') throw new Error('boom');
    });
    await expect(s.flushDeferredNotifications()).resolves.toBe(3);
    expect(findArgs[0]).toEqual({ status: 'DEFERRED' });
    expect(delivered).toEqual(['n1', 'n2', 'n3']);
  });

  it('with nothing deferred it attempts nothing', async () => {
    const s = svc();
    s.model = { find: jest.fn(() => ({ sort: () => ({ limit: () => Promise.resolve([]) }) })) };
    s.deliverById = jest.fn();
    await expect(s.flushDeferredNotifications()).resolves.toBe(0);
    expect(s.deliverById).not.toHaveBeenCalled();
  });
});

describe('WhatsApp honesty in deliverById (B5-M14)', () => {
  const user = { id: 'u-1', phone: '+966500000000', email: null, lang: 'ar' };
  function deliverSetup(waResult?: 'sent' | 'skipped' | 'failed') {
    const s = svc();
    const updates: any[] = [];
    const notif = { id: 'n-1', user_id: 'u-1', type: 'order', title_key: 'notif.order_placed', body_key: 'b', delivery: {} };
    s.model = {
      findOne: jest.fn(async () => notif),
      updateOne: jest.fn(async (_q: any, u: any) => { updates.push(u); return { matchedCount: 1 }; }),
      db: { model: () => ({ findOne: () => ({ lean: async () => user }) }) },
    };
    s.deliveryPrefs = jest.fn(async () => ({ push: false, email: false })); // WhatsApp is the only attempted channel
    s.resolveNotificationText = jest.fn(async () => ({ title: 'T', body: 'B' }));
    if (waResult) s.sendWhatsApp = jest.fn(async () => waResult);
    return { s, updates };
  }

  it('unconfigured WhatsApp (the real sender, no API key) records SKIPPED — not SENT, not FAILED, no throw', async () => {
    const saved = process.env.INFOBIP_API_KEY;
    delete process.env.INFOBIP_API_KEY;
    try {
      const { s, updates } = deliverSetup();
      await expect(s.deliverById('n-1')).resolves.toBeUndefined();
      const set = updates[updates.length - 1].$set;
      expect(set.delivery.whatsapp.status).toBe('SKIPPED');
      expect(set.delivery.whatsapp.last_error).toBe('whatsapp_not_configured');
      expect(set.status).toBe('SKIPPED');
    } finally {
      if (saved !== undefined) process.env.INFOBIP_API_KEY = saved;
    }
  });

  it('a provider failure records FAILED and the delivery throws for retry (as before)', async () => {
    const { s, updates } = deliverSetup('failed');
    await expect(s.deliverById('n-1')).rejects.toThrow(BadGatewayException);
    const set = updates[updates.length - 1].$set;
    expect(set.delivery.whatsapp.status).toBe('FAILED');
    expect(set.status).toBe('FAILED');
  });

  it('a real send still records SENT', async () => {
    const { s, updates } = deliverSetup('sent');
    await expect(s.deliverById('n-1')).resolves.toBeUndefined();
    const set = updates[updates.length - 1].$set;
    expect(set.delivery.whatsapp.status).toBe('SENT');
    expect(set.status).toBe('SENT');
  });

  it('sendWhatsApp itself reports skipped when unconfigured', async () => {
    const saved = process.env.INFOBIP_API_KEY;
    delete process.env.INFOBIP_API_KEY;
    try {
      await expect(svc().sendWhatsApp({ title_key: 'k' }, '+966500000000')).resolves.toBe('skipped');
    } finally {
      if (saved !== undefined) process.env.INFOBIP_API_KEY = saved;
    }
  });
});
