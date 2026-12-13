/**
 * Owner model 2026-12-11 (platform-only): approve() accepts a provider only
 * when their own licence file is complete and legal. Before this gate a lab,
 * hospital, radiology centre or nursing company could be approved — and
 * shown to patients with license_verified: true — with no licence number,
 * no documents, or a rejected facility licence, because the only licence
 * check was the SCFHS practitioner gate.
 */
import { ConflictException } from '@nestjs/common';
import { ProviderAdminService } from './provider-admin.service';
import { ProviderAccountStatus } from '../provider.enums';

const ADMIN = { id: 'admin-1', role: 'admin' };
const future = () => new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString();
const LAB_DOCS = ['commercial_registration', 'facility_license', 'iban_letter']
  .map((doc_type) => ({ doc_type, review_status: 'pending' }));

function setup(profile: any, docs: any[]) {
  const profileCol = { findOne: jest.fn(async () => profile), updateMany: jest.fn(async () => ({ modifiedCount: 1 })) };
  const usersCol = { findOne: jest.fn(async () => null), updateOne: jest.fn(async () => ({})) };
  const db = { collection: jest.fn((n: string) => (n === 'users' ? usersCol : profileCol)) };
  const account = {
    id: 'acc-1', status: ProviderAccountStatus.PENDING_ADMIN_APPROVAL, status_history: [],
    provider_type: 'laboratory', email: 'lab@example.com',
    save: jest.fn(async function (this: any) { return this; }), toObject() { return { ...this }; },
  };
  const accounts = { findOne: jest.fn(async () => account), model: { db } };
  const docsRepo = { find: jest.fn(async () => docs), updateMany: jest.fn(async () => ({})) };
  const generic = { updateOne: jest.fn(), updateMany: jest.fn(), findOne: jest.fn(async () => null), create: jest.fn() };
  const svc = new ProviderAdminService(accounts as any, generic as any, docsRepo as any, generic as any,
    { create: jest.fn() } as any, { processEntity: jest.fn(async () => ({})) } as any,
    { emit: jest.fn() } as any, { decideFor: jest.fn(), store: jest.fn() } as any,
    { refresh: jest.fn(async () => ({})) } as any);
  return { svc, account, profileCol };
}

describe('ProviderAdminService.approve licence-completeness gate', () => {
  it('refuses an undocumented lab and changes nothing', async () => {
    const { svc, account, profileCol } = setup({ id: 'p1', type: 'laboratory', vat_registration_status: 'not_registered' }, []);
    await expect(svc.approve(ADMIN, 'acc-1', {})).rejects.toBeInstanceOf(ConflictException);
    expect(account.status).toBe(ProviderAccountStatus.PENDING_ADMIN_APPROVAL);
    expect(account.save).not.toHaveBeenCalled();
    expect(profileCol.updateMany).not.toHaveBeenCalled();
  });

  it('refuses when the facility licence document was rejected in review', async () => {
    const docs = LAB_DOCS.map((d) => (d.doc_type === 'facility_license' ? { ...d, review_status: 'rejected' } : d));
    const { svc, account } = setup(
      { id: 'p1', type: 'laboratory', vat_registration_status: 'not_registered', moh_license_number: 'MOH-1', license_expiry_date: future() }, docs);
    await expect(svc.approve(ADMIN, 'acc-1', {})).rejects.toMatchObject({
      response: { code: 'licence_review_incomplete', missing: ['document_rejected:facility_license'] },
    });
    expect(account.status).toBe(ProviderAccountStatus.PENDING_ADMIN_APPROVAL);
  });

  it('refuses a lapsed facility licence', async () => {
    const { svc } = setup(
      { id: 'p1', type: 'laboratory', vat_registration_status: 'not_registered', moh_license_number: 'MOH-1', license_expiry_date: '2020-01-01T00:00:00Z' },
      LAB_DOCS);
    await expect(svc.approve(ADMIN, 'acc-1', {})).rejects.toMatchObject({
      response: { code: 'licence_review_incomplete', missing: ['licence_expired'] },
    });
  });

  it('approves a complete, legal lab file', async () => {
    const { svc, account } = setup(
      { id: 'p1', type: 'laboratory', vat_registration_status: 'not_registered', moh_license_number: 'MOH-1', license_expiry_date: future() },
      LAB_DOCS);
    await svc.approve(ADMIN, 'acc-1', {});
    expect(account.status).toBe(ProviderAccountStatus.APPROVED);
  });
});
