import { enforceRxRules } from './rx-rules';

/** Fake connection: catalogue flags from `medicines`, prescription row from `prescriptions`. */
function connWith(rx: Record<string, unknown> | null) {
  return {
    collection: (name: string) => ({
      find: () => ({
        toArray: async () => (name === 'medicines'
          ? [{ id: 'med-rx', name_en: 'RxMed', requires_prescription: true, controlled: false }]
          : []),
      }),
      findOne: async () => (name === 'prescriptions' ? rx : null),
    }),
  } as never;
}

const order = () => ({ items: [{ medicine_id: 'med-rx', name_en: 'RxMed' }], prescription_id: 'rx-1' });

describe('enforceRxRules prescription validity (item 15)', () => {
  it('accepts an in-date, unspent prescription of the same patient', async () => {
    await expect(enforceRxRules(connWith({ state: 'CREATED_BY_DOCTOR', valid_until: new Date(Date.now() + 86_400_000) }), 'p1', order())).resolves.toBeUndefined();
  });

  it('accepts an unset valid_until (unknown is not expired; pharmacist verification is downstream)', async () => {
    await expect(enforceRxRules(connWith({ state: 'UPLOADED_BY_PATIENT' }), 'p1', order())).resolves.toBeUndefined();
  });

  it('refuses an expired prescription by name', async () => {
    await expect(enforceRxRules(connWith({ state: 'CREATED_BY_DOCTOR', valid_until: new Date(Date.now() - 86_400_000) }), 'p1', order()))
      .rejects.toMatchObject({ response: { code: 'prescription_expired' } });
  });

  it.each(['DISPENSED', 'ARCHIVED'])('refuses a spent (%s) prescription by name', async (state) => {
    await expect(enforceRxRules(connWith({ state }), 'p1', order()))
      .rejects.toMatchObject({ response: { code: 'prescription_not_usable' } });
  });

  it('still refuses Rx lines with no prescription evidence at all', async () => {
    await expect(enforceRxRules(connWith(null), 'p1', order()))
      .rejects.toMatchObject({ response: { code: 'prescription_required' } });
  });
});
