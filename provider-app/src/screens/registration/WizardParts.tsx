// UI pieces shared by the registration wizards: document picker and tiles, the approval notice, the merged page.
import React, { useRef, useState } from 'react';
import { Alert, Text, TouchableOpacity, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { useLang, useTheme, useToast } from '../../context';
import type { TKey } from '../../i18n';
import { NBtn, NDatePickerSheet, NHeader, NInput, NScroll, WizardSection } from '../../components/ui';
import { isFutureLicenseDate } from '../doctor/doctorRegistrationFields';
import { I, IBg } from '../../components/icons';
import { FS, FW, R, SP } from '../../constants';
import { useStepSaver } from './kit';
import { useUploadsEnabled } from '../../hooks/useUploadsEnabled';
import { UploadsUnavailable } from '../../components/UploadsUnavailable';
import type { Saver, StepProps, Uploader, VatStatusChoice } from './kit';
import { vatNumberDigits } from './kit';

/** Camera, gallery or file picker for one document field; the picked uri goes into `data[field]`. */
export function useDocumentPicker<T>(update: (patch: Partial<T>) => void) {
  const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const { show } = useToast();
  const uploadsOn = useUploadsEnabled();
  return (field: keyof T) => {
    if (!uploadsOn) { show(tt('wizard.049b8ac6'), 'warning'); return; }
    const attach = (uri: string) => {
      update({ [field]: uri } as unknown as Partial<T>);
      show(tt('wizard.1207ee84'), 'success');
    };
    Alert.alert(
      tt('wizard.67b9e3e8'),
      tt('wizard.d6a69aca'),
      [
        {
          text: tt('wizard.20386009'),
          onPress: async () => {
            const { status } = await ImagePicker.requestCameraPermissionsAsync();
            if (status !== 'granted') { show(tt('wizard.625aa899'), 'error'); return; }
            const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
            if (!result.canceled) attach(result.assets[0].uri);
          },
        },
        {
          text: tt('wizard.cbd951ae'),
          onPress: async () => {
            const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
            if (!result.canceled) attach(result.assets[0].uri);
          },
        },
        {
          text: tt('wizard.35a13178'),
          onPress: async () => {
            const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
            if (!result.canceled && result.assets && result.assets.length > 0) attach(result.assets[0].uri);
          },
        },
        { text: tt('wizard.210b779f'), style: 'cancel' },
      ],
    );
  };
}

/** Square upload tile (grid of 2 or 3 per row). */
export function DocCard({ label, done, onPress, required, testID }: { label: string; done: boolean; onPress: () => void; required?: boolean; testID?: string }) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const uploadsOn = useUploadsEnabled();
  if (!uploadsOn && !done) return <View style={{ flex: 1, marginHorizontal: 2 }}><UploadsUnavailable /></View>;
  return (
    <TouchableOpacity testID={testID} onPress={onPress} style={{
      flex: 1, minHeight: 90, borderRadius: R.xl, borderWidth: 1, padding: SP.lg, marginHorizontal: 2,
      alignItems: 'center', justifyContent: 'center',
      backgroundColor: done ? theme.successBg : theme.surface2, borderColor: done ? theme.success : theme.border,
      borderStyle: done ? 'solid' : 'dashed',
    }}>
      <IBg name={done ? 'check' : 'upload'} size={16} color={done ? theme.success : theme.textSub} bg={done ? theme.successBg : theme.surface3} />
      <Text style={{ fontSize: FS.sm, color: done ? theme.success : theme.text, fontWeight: FW.semi, textAlign: 'center', marginTop: SP.xs }}>
        {label}{required && !done && <Text style={{ color: theme.danger }}> *</Text>}
      </Text>
      <Text style={{ fontSize: FS.xs, color: done ? theme.success : theme.textSub, marginTop: 2 }}>
        {done ? (tt('wizard.ade4f9ec')) : (tt('wizard.94c870f1'))}
      </Text>
    </TouchableOpacity>
  );
}

/** Full-width upload row with an optional hint. */
export function DocBtn({ label, desc, done, onPress, testID }: { label: string; desc?: string; done: boolean; onPress: () => void; testID?: string }) {
  const { theme } = useTheme();
  const uploadsOn = useUploadsEnabled();
  if (!uploadsOn && !done) return <UploadsUnavailable style={{ marginBottom: SP.md }} />;
  return (
    <TouchableOpacity testID={testID} onPress={onPress} style={{
      padding: SP.lg, borderWidth: 1, borderStyle: 'dashed', borderRadius: R.lg, alignItems: 'center', marginBottom: SP.md,
      borderColor: done ? theme.success : theme.border, backgroundColor: done ? theme.successBg : theme.surface2,
    }}>
      <I name={done ? 'checkCircle' : 'upload'} size={24} color={done ? theme.success : theme.primary} />
      <Text style={{ fontSize: FS.sm, fontWeight: FW.bold, color: done ? theme.success : theme.text, marginTop: SP.sm }}>{label}</Text>
      {desc ? <Text style={{ fontSize: FS.xs, color: theme.textSub, marginTop: 4 }}>{desc}</Text> : null}
    </TouchableOpacity>
  );
}

export interface NoticeText { titleAr: string; titleEn: string; p1Ar: string; p1En: string; p2Ar: string; p2En: string }

/** "Nothing goes live before the admin approves it": the notice every registration shows once. */
export function ApprovalNotice({ text }: { text: NoticeText }) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const align = AR ? 'right' : 'left';
  return (
    <View style={{ backgroundColor: theme.dangerBg, padding: SP.xl, borderRadius: R.lg, borderWidth: 1, borderColor: theme.danger, marginTop: SP.lg }}>
      <View style={{ alignSelf: 'center', marginBottom: SP.md }}><I name="info" size={40} color={theme.danger} /></View>
      <Text style={{ fontSize: FS.lg, fontWeight: FW.bold, color: theme.danger, textAlign: 'center', marginBottom: SP.md }}>{AR ? text.titleAr : text.titleEn}</Text>
      <Text style={{ fontSize: FS.md, color: theme.text, textAlign: align, lineHeight: 24, marginBottom: SP.md }}>{AR ? text.p1Ar : text.p1En}</Text>
      {(AR ? text.p2Ar : text.p2En) ? <Text style={{ fontSize: FS.md, color: theme.text, textAlign: align, lineHeight: 24 }}>{AR ? text.p2Ar : text.p2En}</Text> : null}
    </View>
  );
}

/** The notice as a wizard section (nothing to save). */
export function NoticeSection<T>({ text, submitRef }: { text: NoticeText } & Pick<StepProps<T>, 'submitRef'>) {
  useStepSaver(submitRef, () => true);
  return <ApprovalNotice text={text} />;
}

// ─── Merged page ────────────────────────────────────────────────────────────────

export interface PageSection<T> {
  comp: React.ComponentType<StepProps<T>>;
  titleAr: string; titleEn: string;
}
export interface WizardPage<T> {
  titleAr: string; titleEn: string; subAr: string; subEn: string;
  sections: PageSection<T>[];
}

/** Stacks a page's sections and runs their savers in order; the first one that returns false keeps the person here. */
export function MergedPage<T>({ page, step, total, onBack, onNext, data, update, uploads }: {
  page: WizardPage<T>; step: number; total: number; onBack: () => void; onNext: () => void;
  data: T; update: (patch: Partial<T>) => void; uploads: Uploader;
}) {
  const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const savers = useRef<Saver[]>([]);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    if (busy) return;
    setBusy(true);
    try {
      for (let i = 0; i < page.sections.length; i++) {
        const ok = await savers.current[i]?.();
        if (ok === false) return; // the section already showed what is wrong
      }
      onNext();
    } finally { setBusy(false); }
  };
  return (
    <NScroll>
      <NHeader title={AR ? page.titleAr : page.titleEn} sub={AR ? page.subAr : page.subEn} step={step} total={total} onBack={onBack} />
      {page.sections.map((s, idx) => {
        const Comp = s.comp;
        return (
          <WizardSection key={idx} title={AR ? s.titleAr : s.titleEn}>
            <Comp submitRef={(fn: Saver) => { savers.current[idx] = fn; }} data={data} update={update} uploads={uploads} />
          </WizardSection>
        );
      })}
      <NBtn testID="reg-next" label={tt('wizard.f74c02bd')} onPress={go} loading={busy} style={{ marginTop: SP.sm }} />
    </NScroll>
  );
}

/** The licence expiry date every provider type gives at registration: picked from a calendar, required, never in the past (the server refuses a lapsed licence too). */
export function LicenseExpiryField({ value, onChange, error, label, testID }: { value: string; onChange: (v: string) => void; error?: string; label?: string; testID?: string }) {
  const { lang, t: tt } = useLang();
  const { show } = useToast();
  const AR = lang === 'ar';
  const [open, setOpen] = useState(false);
  return (
    <View>
      <TouchableOpacity testID={testID} onPress={() => setOpen(true)} accessibilityRole="button">
        <NInput label={label || (tt('wizard.50ede357'))} placeholder={tt('wizard.e2701538')} value={value} onChange={() => {}} editable={false} required error={error} />
      </TouchableOpacity>
      <NDatePickerSheet
        visible={open}
        value={value}
        onChange={(v: string) => {
          if (!isFutureLicenseDate(v)) { show(tt('wizard.8d54a6d7'), 'error'); return; }
          onChange(v);
        }}
        onClose={() => setOpen(false)}
        title={tt('wizard.50ede357')}
      />
    </View>
  );
}

/** null = fine. The message for the date field of a wizard. */
export function licenseExpiryError(value: string, AR: boolean, tt: (k: TKey) => string): string | null {
  if (!value) return tt('rrck.826fbd55');
  return isFutureLicenseDate(value) ? null : (tt('rrck.0b68512b'));
}

/**
 * The Saudi VAT-registration declaration (C5) every provider type makes in its legal/KYC step:
 * registered or not, and — only when registered — the 15-digit VAT number. Approval is blocked
 * server-side until this is declared, so the step cannot be passed without it.
 */
export function VatDeclarationField({ status, number, onStatus, onNumber, statusError, numberError }: {
  status: VatStatusChoice; number: string;
  onStatus: (v: VatStatusChoice) => void; onNumber: (v: string) => void;
  statusError?: string; numberError?: string;
}) {
  const { theme } = useTheme(); const { lang, t: tt } = useLang(); const AR = lang === 'ar';
  const options = [
    { val: 'registered' as const, label: tt('wizard.vatRegistered') },
    { val: 'not_registered' as const, label: tt('wizard.vatNotRegistered') },
  ];
  return (
    <View>
      <Text style={{ fontSize: FS.sm, fontWeight: FW.semi, color: theme.text, marginBottom: SP.sm, textAlign: AR ? 'right' : 'left' }}>
        {tt('wizard.vatStatus')}<Text style={{ color: theme.danger }}> *</Text>
      </Text>
      <View style={{ flexDirection: AR ? 'row-reverse' : 'row', gap: SP.md, marginBottom: SP.sm }}>
        {options.map((o) => (
          <TouchableOpacity key={o.val} testID={`reg-vat-status-${o.val}`} accessibilityRole="button"
            accessibilityState={{ selected: status === o.val }} onPress={() => onStatus(o.val)}
            style={{ flex: 1, padding: SP.md, borderWidth: 1, borderRadius: R.md, alignItems: 'center',
              borderColor: status === o.val ? theme.primary : theme.border,
              backgroundColor: status === o.val ? theme.primaryLight : theme.bg }}>
            <Text style={{ color: status === o.val ? theme.primary : theme.text, fontWeight: status === o.val ? FW.bold : FW.semi }}>{o.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {statusError
        ? <Text style={{ fontSize: FS.xs, color: theme.danger, marginBottom: SP.md, textAlign: AR ? 'right' : 'left' }}>{statusError}</Text>
        : <Text style={{ fontSize: FS.xs, color: theme.textSub, marginBottom: SP.md, textAlign: AR ? 'right' : 'left', lineHeight: 18 }}>{tt('wizard.vatStatusHint')}</Text>}
      {status === 'registered' && (
        <NInput testID="reg-field-vat-number" label={tt('wizard.vatNumber')} placeholder="300000000000003"
          value={number} onChange={(v) => onNumber(vatNumberDigits(v).slice(0, 15))}
          required error={numberError} kbType="numeric" maxLen={15} hint={tt('wizard.vatNumberHint')} />
      )}
    </View>
  );
}
