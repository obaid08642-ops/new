import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, ActivityIndicator } from 'react-native';
import { useTheme, useLang, useToast } from '../../context';
import { NBtn, NInput, NHeader } from '../../components/ui';
import { SP, FS } from '../../constants';
import client from '../../api/client';
import { DETAIL_FIELDS, changedDetails, detailProblems, detailsFromProfile, type DetailField, type Details } from '../../utils/resubmitDetails';
import { VatDeclarationField } from '../registration/WizardParts';
import type { VatStatusChoice } from '../registration/kit';

const LABELS: Record<DetailField, [string, string]> = {
  name_ar: ['الاسم بالعربية', 'Name (Arabic)'],
  name_en: ['الاسم بالإنجليزية', 'Name (English)'],
  license_number: ['رقم الترخيص', 'Licence number'],
  license_expiry_date: ['تاريخ انتهاء الترخيص (YYYY-MM-DD)', 'Licence expiry date (YYYY-MM-DD)'],
  iban: ['رقم الآيبان', 'IBAN'],
  bank_account_name: ['اسم صاحب الحساب البنكي', 'Bank account holder'],
  city: ['المدينة', 'City'],
  vat_registration_status: ['حالة التسجيل في ضريبة القيمة المضافة', 'VAT registration status'],
  vat_number: ['الرقم الضريبي', 'VAT number'],
};

/** Correct the registration details a reviewer pointed at, then go back to the status screen to resubmit. Saves through POST /provider-onboarding/step2. */
export function ResubmitDetailsScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme(); const { lang, t, t: tt } = useLang(); const { show } = useToast(); const AR = lang === 'ar';
  const [initial, setInitial] = useState<Details | null>(null);
  const [edited, setEdited] = useState<Details | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [bad, setBad] = useState<DetailField[]>([]);
  const [saving, setSaving] = useState(false);

  const load = () => {
    setLoadFailed(false);
    client.get('/provider-onboarding/progress').then((res) => {
      const d = detailsFromProfile(res?.data?.data || res?.data);
      setInitial(d); setEdited(d);
    }).catch(() => setLoadFailed(true));
  };
  useEffect(load, []);

  const save = async () => {
    if (!initial || !edited) return;
    const changed = changedDetails(initial, edited);
    if (!Object.keys(changed).length) { show(tt('rrn.18668451'), 'info'); return; }
    const problems = detailProblems(changed, edited);
    setBad(problems);
    if (problems.length) { show(tt('rrn.cdf058ec'), 'error'); return; }
    setSaving(true);
    try {
      await client.post('/provider-onboarding/step2', changed);
      show(tt('rrn.f7f22d44'), 'success');
      onBack();
    } catch (e) {
      const m = (e as { response?: { data?: { message?: unknown } } } | null)?.response?.data?.message;
      show(typeof m === 'string' && m ? m : (tt('rrn.5cac62cd')), 'error');
    } finally { setSaving(false); }
  };

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={t('resubmit.title')} onBack={onBack} />
      {loadFailed ? (
        <View style={{ padding: SP.xl, gap: SP.md }}>
          <Text style={{ color: theme.text, fontSize: FS.md, textAlign: AR ? 'right' : 'left' }}>{t('resubmit.loadFailed')}</Text>
          <NBtn label={t('common.retry')} onPress={load} />
        </View>
      ) : !edited ? (
        <View style={{ padding: SP.xl }}><ActivityIndicator color={theme.primary} /></View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: SP.lg, gap: SP.md }} keyboardShouldPersistTaps="handled">
          {DETAIL_FIELDS.filter((f) => f !== 'vat_registration_status' && f !== 'vat_number').map((f) => (
            <NInput key={f} label={LABELS[f][AR ? 0 : 1]} value={edited[f]} onChange={(v) => { setEdited({ ...edited, [f]: v }); if (bad.includes(f)) setBad(bad.filter((x) => x !== f)); }}
              caps={f === 'iban' ? 'characters' : 'none'} kbType={f === 'license_expiry_date' ? 'numbers-and-punctuation' : undefined}
              error={bad.includes(f) ? (tt('rrn.52e6bb5c')) : undefined} />
          ))}
          {/* C5: an applicant sent back for corrections can also make the VAT declaration approval needs. */}
          <VatDeclarationField
            status={(edited.vat_registration_status === 'registered' || edited.vat_registration_status === 'not_registered' ? edited.vat_registration_status : '') as VatStatusChoice}
            number={edited.vat_number}
            onStatus={(v) => { setEdited({ ...edited, vat_registration_status: v }); setBad(bad.filter((x) => x !== 'vat_registration_status')); }}
            onNumber={(v) => { setEdited({ ...edited, vat_number: v }); setBad(bad.filter((x) => x !== 'vat_number')); }}
            statusError={bad.includes('vat_registration_status') ? tt('wizard.vatStatusRequired') : undefined}
            numberError={bad.includes('vat_number') ? tt('wizard.vatNumberInvalid') : undefined} />
          <NBtn label={t('common.save')} loading={saving} onPress={save} />
        </ScrollView>
      )}
    </View>
  );
}

export default ResubmitDetailsScreen;
