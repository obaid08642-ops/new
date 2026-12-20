/**
 * Owner model 2026-12-11 (platform-only): a provider is accepted/shown only
 * when their own licence file is complete and legal. These are the negative
 * cases first — unlicensed, undocumented, rejected-document and lapsed
 * providers must never pass — plus the complete-file pass.
 */
import { licenceReviewProblems, licenceReviewComplete } from './licence-review';

const LAB_DOCS = ['commercial_registration', 'facility_license', 'iban_letter'];
const future = () => new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
const past = () => new Date(Date.now() - 90 * 24 * 3600 * 1000).toISOString();
const doc = (doc_type: string, review_status = 'pending') => ({ doc_type, review_status });

describe('licenceReviewProblems', () => {
  it('passes a complete facility file (MoH number, live expiry, all required docs)', () => {
    const input = {
      type: 'laboratory',
      profile: { moh_license_number: 'MOH-1', license_expiry_date: future() },
      documents: LAB_DOCS.map((t) => doc(t)),
      requiredDocuments: LAB_DOCS,
    };
    expect(licenceReviewProblems(input)).toEqual([]);
    expect(licenceReviewComplete(input)).toBe(true);
  });

  it('refuses a provider with no licence number and no documents at all', () => {
    expect(licenceReviewProblems({ type: 'hospital', profile: {}, documents: [], requiredDocuments: LAB_DOCS }))
      .toEqual(['licence_number_missing', ...LAB_DOCS.map((t) => `missing_document:${t}`)]);
  });

  it('refuses when the profile itself is missing (admin-created, never completed)', () => {
    const problems = licenceReviewProblems({ type: 'pharmacy', profile: null, documents: [], requiredDocuments: LAB_DOCS });
    expect(problems).toContain('licence_number_missing');
    expect(problems).toContain('missing_document:facility_license');
  });

  it('refuses a lapsed licence even with every document present', () => {
    const problems = licenceReviewProblems({
      type: 'laboratory',
      profile: { moh_license_number: 'MOH-1', license_expiry_date: past() },
      documents: LAB_DOCS.map((t) => doc(t, 'approved')),
      requiredDocuments: LAB_DOCS,
    });
    expect(problems).toEqual(['licence_expired']);
  });

  it('a missing expiry blocks only when the deployment requires one; lapsed always blocks', () => {
    const base = { type: 'laboratory', profile: { license_number: 'L1' }, documents: LAB_DOCS.map((t) => doc(t)), requiredDocuments: LAB_DOCS };
    expect(licenceReviewProblems(base)).toEqual([]);
    expect(licenceReviewProblems({ ...base, expiryRequired: true })).toEqual(['licence_expiry_missing']);
  });

  it('refuses when a required document was rejected or sent back for replacement', () => {
    const problems = licenceReviewProblems({
      type: 'laboratory',
      profile: { moh_license_number: 'MOH-1', license_expiry_date: future() },
      documents: [doc('commercial_registration'), doc('facility_license', 'rejected'), doc('iban_letter', 'needs_replacement')],
      requiredDocuments: LAB_DOCS,
    });
    expect(problems).toEqual(['document_rejected:facility_license', 'document_needs_replacement:iban_letter']);
  });

  it('a fresh re-upload clears an older rejected copy of the same document', () => {
    const problems = licenceReviewProblems({
      type: 'laboratory',
      profile: { moh_license_number: 'MOH-1', license_expiry_date: future() },
      documents: [...LAB_DOCS.map((t) => doc(t)), doc('facility_license', 'rejected')],
      requiredDocuments: LAB_DOCS,
    });
    expect(problems).toEqual([]);
  });

  it('legacy untyped uploads count only when no typed rows exist at all', () => {
    const legacy = {
      type: 'laboratory',
      profile: { license_number: 'L1', license_documents: ['a', 'b', 'c'] },
      documents: [],
      requiredDocuments: LAB_DOCS,
    };
    expect(licenceReviewProblems(legacy)).toEqual([]);
    // Once typed rows exist they are the record: untyped files no longer cover gaps.
    const mixed = { ...legacy, documents: [doc('commercial_registration')] };
    expect(licenceReviewProblems(mixed)).toEqual(['missing_document:facility_license', 'missing_document:iban_letter']);
    // Too few untyped files never covers the set.
    const few = { ...legacy, profile: { license_number: 'L1', license_documents: ['a'] } };
    expect(licenceReviewProblems(few)).toHaveLength(3);
  });

  it('accepts each authority number field (MoH, general, SCFHS, SFDA)', () => {
    for (const field of ['moh_license_number', 'license_number', 'scfhs_license_number', 'sfda_license_number']) {
      const problems = licenceReviewProblems({
        type: 'pharmacy',
        profile: { [field]: 'X-1', license_expiry_date: future() },
        documents: LAB_DOCS.map((t) => doc(t)),
        requiredDocuments: LAB_DOCS,
      });
      expect(problems).toEqual([]);
    }
  });
});
