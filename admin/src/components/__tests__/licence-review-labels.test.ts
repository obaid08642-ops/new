import { describe, expect, it } from 'vitest';
import { licenceProblemLabel, licenceReviewView } from '@/components/licence-review-labels';

describe('admin licence-review labels (#3034 residual: render licence_review)', () => {
  it('labels every backend problem code in Arabic, keeping the document type', () => {
    expect(licenceProblemLabel('licence_number_missing')).toBe('رقم الترخيص غير مسجل');
    expect(licenceProblemLabel('licence_expired')).toBe('الترخيص منتهي الصلاحية');
    expect(licenceProblemLabel('licence_expiry_missing')).toBe('تاريخ انتهاء الترخيص غير مسجل');
    expect(licenceProblemLabel('missing_document:facility_licence')).toBe('مستند مطلوب غير مرفوع: facility_licence');
    expect(licenceProblemLabel('document_rejected:commercial_registration')).toBe('مستند مرفوض ويحتاج إعادة رفع: commercial_registration');
    expect(licenceProblemLabel('document_needs_replacement:id_card')).toBe('مستند يحتاج استبدالاً: id_card');
  });

  it('never hides an unknown code — it is shown verbatim', () => {
    expect(licenceProblemLabel('some_new_code')).toBe('some_new_code');
    expect(licenceProblemLabel('some_new_code:doc')).toBe('some_new_code:doc');
    expect(licenceProblemLabel('')).toBe('');
  });

  it('view: absent block renders nothing; problems win over a complete flag', () => {
    expect(licenceReviewView(undefined)).toBeNull();
    expect(licenceReviewView(null)).toBeNull();
    expect(licenceReviewView('nope')).toBeNull();
    expect(licenceReviewView({ complete: true, problems: [], required_documents: ['a'] }))
      .toEqual({ complete: true, problems: [], requiredDocuments: ['a'] });
    expect(licenceReviewView({ complete: true, problems: ['licence_expired'] })?.complete).toBe(false);
    expect(licenceReviewView({ complete: false, problems: [] })?.complete).toBe(false);
    expect(licenceReviewView({ problems: ['missing_document:x', ''], required_documents: [1, 'b'] }))
      .toEqual({ complete: false, problems: ['missing_document:x'], requiredDocuments: ['b'] });
  });
});
