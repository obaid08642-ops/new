/**
 * B2 (owner+lawyer decisions 2026-12-13): consent separation. Health-data
 * processing and cross-border transfer are their own explicit purposes —
 * accepting analytics/marketing (or terms/privacy) never sets them, and a
 * banner update that omits them preserves the stored choice instead of
 * silently resetting it.
 */
import { PdplService } from '../users/pdpl.service';

function pdplWith(users: Record<string, any> = {}) {
  const keyOf = (q: any) => (q && typeof q.id === 'object' ? q.id.$eq : q?.id);
  const userModel: any = {
    findOne: jest.fn((q: any) => {
      const d = users[keyOf(q)] || null;
      return Object.assign(Promise.resolve(d), { lean: async () => d });
    }),
    updateOne: jest.fn(async (f: any, u: any) => {
      const id = keyOf(f);
      users[id] = { ...(users[id] || {}), ...u?.$set };
      return { modifiedCount: 1 };
    }),
  };
  return { svc: new PdplService({} as any, userModel), users };
}

describe('B2 consent separation', () => {
  it('analytics/marketing acceptance does not imply health or transfer consent', async () => {
    const { svc } = pdplWith({ u1: { id: 'u1' } });
    await svc.setConsentChoices('u1', { analytics: true, marketing: true });
    const out: any = await svc.getConsentChoices('u1');
    expect(out.choices.health_processing).toBeUndefined();
    expect(out.choices.cross_border_transfer).toBeUndefined();
  });

  it('health and transfer are stored as independent choices', async () => {
    const { svc } = pdplWith({ u1: { id: 'u1' } });
    await svc.setConsentChoices('u1', {
      analytics: false, marketing: false, health_processing: true, cross_border_transfer: false,
    });
    const out: any = await svc.getConsentChoices('u1');
    expect(out.choices).toMatchObject({
      analytics: false, marketing: false, health_processing: true, cross_border_transfer: false,
    });
  });

  it('a banner update omitting the sensitive purposes preserves them', async () => {
    const { svc } = pdplWith({
      u1: { id: 'u1', consent_choices: { analytics: true, marketing: true, health_processing: true, cross_border_transfer: true } },
    });
    await svc.setConsentChoices('u1', { analytics: false, marketing: false });
    const out: any = await svc.getConsentChoices('u1');
    expect(out.choices).toMatchObject({
      analytics: false, marketing: false, health_processing: true, cross_border_transfer: true,
    });
  });

  it('withdrawing one sensitive purpose leaves the other untouched', async () => {
    const { svc } = pdplWith({
      u1: { id: 'u1', consent_choices: { analytics: true, marketing: true, health_processing: true, cross_border_transfer: true } },
    });
    await svc.setConsentChoices('u1', { analytics: true, marketing: true, cross_border_transfer: false });
    const out: any = await svc.getConsentChoices('u1');
    expect(out.choices.health_processing).toBe(true);
    expect(out.choices.cross_border_transfer).toBe(false);
  });

  it('non-boolean sensitive choices are rejected, not guessed', async () => {
    const { svc } = pdplWith({ u1: { id: 'u1' } });
    await expect(
      svc.setConsentChoices('u1', { analytics: true, marketing: true, health_processing: 'yes' } as any),
    ).rejects.toThrow();
  });
});
