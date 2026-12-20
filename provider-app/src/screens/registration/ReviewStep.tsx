// The last page of every registration: summary, bank account, contract, signature, e-mail OTP, submit.
// A provider type supplies its summary rows, its pre-submit check and the calls that send its own data (`run`).
import { errorCode, submitErrorKey } from '../../utils/contractEvents';
import React, { useState } from 'react';
import { Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useLang, useTheme, useToast } from '../../context';
import type { TKey } from '../../i18n';
import { NBtn, NCard, NCheckbox, NHeader, NInput } from '../../components/ui';
import { ContractModal } from '../../components/ContractModal';
import { OtpModal } from '../../components/OtpModal';
import { SignatureCanvasModal } from '../../components/SignatureCanvasModal';
import { sendEmailOtp, verifyEmailOtp } from '../../api/otp';
import { sanitizeWizardData } from '../../api/provider';
import { I } from '../../components/icons';
import { FS, FW, R, SP } from '../../constants';
import { Validate } from '../../security/Security';
import { RegistrationSuccess } from '../shared/SharedScreens';
import { apiMessage, finishApplication } from './kit';
import type { Uploader } from './kit';
import { ApprovalNotice } from './WizardParts';
import type { NoticeText } from './WizardParts';

/** Fields the review page itself edits or reads, present on every provider type's data. */
export interface ReviewData {
  iban?: string; accountHolderName?: string; signerName: string; signerRole: string; signatureData: string;
  managerEmail?: string; email?: string;
}

export interface ReviewConfig<T extends ReviewData> {
  /** Passed to the success screen. */
  providerType: string;
  headerAr: string; headerEn: string;
  summary?: { titleAr: string; titleEn: string; rows: (data: T, AR: boolean, tt: (k: TKey, params?: Record<string, string | number>) => string) => { label: string; value: string }[] };
  notice?: NoticeText;
  /** A warning card shown above the summary when it applies to this data (e.g. cash-only services). */
  banner?: (data: T) => { ar: string; en: string } | null;
  signatoryRoleHint: { ar: string; en: string };
  signatureTitle: { ar: string; en: string };
  /** A legal declaration shown above the signature (types that have no agree checkbox). */
  declaration?: { ar: string; en: string };
  agree?: { ar: string; en: string };
  submitLabel: { ar: string; en: string };
  /** An error message to show instead of starting the submit, or null when the data is complete. */
  precheck?: (data: T, AR: boolean, tt: (k: TKey, params?: Record<string, string | number>) => string) => string | null;
  contractPricing?: (data: T) => { labelAr: string; labelEn: string; price: string | number }[];
  /** Sends the type's own data (step3, uploads, step2). Runs before the signature and the bank step. */
  run: (data: T, uploads: Uploader) => Promise<void>;
  coords: (data: T) => { lat: number; lng: number };
}

const emailOf = (d: ReviewData) => d.managerEmail || d.email || '';

export function ReviewStep<T extends ReviewData>({ config, data, update, uploads, step, total, onBack, onDone }: {
  config: ReviewConfig<T>; data: T; update: (patch: Partial<T>) => void; uploads: Uploader;
  step: number; total: number; onBack: () => void; onDone: () => void;
}) {
  const { theme } = useTheme(); const { lang, t, t: tt } = useLang(); const AR = lang === 'ar';
  const { show } = useToast();
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [showContract, setShowContract] = useState(false);
  // the version of the contract the provider read to the end and accepted (the server recorded it with time, device and address)
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const [showSigModal, setShowSigModal] = useState(false);
  const [showOtp, setShowOtp] = useState(false);
  const align = AR ? 'right' : 'left';

  const send = async () => {
    setLoading(true);
    try {
      await config.run(data, uploads);
      const sigUrl = await uploads.signature(data.signatureData);
      await finishApplication(data, sigUrl, config.coords(data), sanitizeWizardData(data));
      show(tt('review.8568c8d2'), 'success');
      setSubmitted(true);
    } catch (e) {
      const key = submitErrorKey(errorCode(e));
      if (key === 'contract.mustAccept') { setAcceptedVersion(null); setShowContract(true); }
      show(key ? t(key) : apiMessage(e, tt('review.8694f076')), key === 'contract.signaturePending' ? 'warning' : 'error');
    } finally {
      setLoading(false);
    }
  };

  const submit = () => {
    if (loading) return;
    const problem = config.precheck?.(data, AR, tt);
    if (problem) { show(problem, 'error'); return; }
    // the IBAN can be edited on this page after the earlier step checked it: check it again before the application goes out
    if ((data as { iban?: string }).iban && !Validate.iban((data as { iban?: string }).iban as string)) { show(tt('review.a1b89e9d'), 'error'); return; }
    if (config.agree && !agreed) { show(tt('review.2ab0fd7d'), 'warning'); return; }
    if (!acceptedVersion) { show(t('contract.mustAccept'), 'warning'); setShowContract(true); return; }
    if (!data.signatureData) { show(tt('review.6e10ecaf'), 'error'); return; }
    // The real e-mail OTP is sent by the backend mailer before the modal opens.
    sendEmailOtp(emailOf(data))
      .then(() => show(tt('review.bc12c856'), 'success'))
      .catch(() => show(tt('review.1dec16f0'), 'error'));
    setShowOtp(true);
  };

  if (submitted) return <RegistrationSuccess onDone={onDone} email={emailOf(data)} providerType={config.providerType} />;

  const label = (t: { ar: string; en: string }) => (AR ? t.ar : t.en);
  const heading = { fontSize: FS.sm, fontWeight: FW.bold, color: theme.text, textAlign: align, marginBottom: SP.sm } as const;
  const rows = config.summary?.rows(data, AR, tt) ?? [];
  const banner = config.banner?.(data) ?? null;

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <View style={{ padding: SP.xl, paddingBottom: 0 }}>
        <NHeader title={AR ? config.headerAr : config.headerEn} step={step} total={total} onBack={onBack} />
      </View>

      <ScrollView style={{ flex: 1, paddingHorizontal: SP.xl }} keyboardShouldPersistTaps="handled">
        {banner && (
          <NCard style={{ backgroundColor: theme.warnBg, marginBottom: SP.lg }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'flex-start', gap: SP.md }}>
              <I name="info" size={16} color={theme.warn} />
              <Text style={{ flex: 1, fontSize: FS.sm, color: theme.warn, lineHeight: 20, textAlign: align }}>{label(banner)}</Text>
            </View>
          </NCard>
        )}

        {config.summary && (
          <NCard style={{ marginBottom: SP.lg }}>
            <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: align, marginBottom: SP.lg }}>
              {AR ? config.summary.titleAr : config.summary.titleEn}
            </Text>
            {rows.map((row, i) => (
              <View key={i} style={{
                flexDirection: AR ? 'row-reverse' : 'row', alignItems: 'center', gap: SP.md, paddingVertical: SP.sm,
                borderBottomWidth: i < rows.length - 1 ? StyleSheet.hairlineWidth : 0, borderBottomColor: theme.border,
              }}>
                <Text style={{ flex: 1, color: theme.textSub, fontSize: FS.sm, textAlign: align }}>{row.label}</Text>
                <Text style={{ color: theme.text, fontWeight: FW.semi, fontSize: FS.sm }}>{row.value}</Text>
              </View>
            ))}
          </NCard>
        )}

        {config.notice && <ApprovalNotice text={config.notice} />}

        <View style={{ marginVertical: SP.lg }}>
          <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: align, marginBottom: SP.sm }}>{tt('review.185780b1')}</Text>
          <NInput testID="reg-field-account-holder-name" label={tt('review.9706b164')} value={data.accountHolderName}
            onChange={(v) => update({ accountHolderName: v } as Partial<T>)} placeholder={tt('review.d1423f6b')} />
          <NInput testID="reg-field-iban" label={tt('review.730b8353')} value={data.iban}
            onChange={(v) => update({ iban: v.toUpperCase().replace(/\s/g, '') } as Partial<T>)} placeholder={tt('phx.8b707323')} maxLen={24} />
          <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: align }}>
            {tt('review.08b2c7a0')}
          </Text>
        </View>

        <TouchableOpacity testID="reg-contract-view" onPress={() => setShowContract(true)} style={{
          backgroundColor: theme.surface, padding: SP.md, borderRadius: R.md, borderWidth: 1, borderColor: theme.primary, alignItems: 'center', marginBottom: SP.lg,
        }}>
          <Text style={{ color: theme.primary, fontWeight: FW.bold, fontSize: FS.md }}>{t('contract.view')}</Text>
        </TouchableOpacity>
        {acceptedVersion && (
          <Text style={{ fontSize: FS.xs, color: theme.success, textAlign: align, marginBottom: SP.md }}>{t('contract.viewAccepted', { version: acceptedVersion })}</Text>
        )}

        <Text style={{ ...heading, marginTop: SP.md }}>{tt('review.493cbd41')}</Text>
        <NInput testID="reg-field-signer-name" value={data.signerName} onChange={(v) => update({ signerName: v } as Partial<T>)} placeholder={tt('review.321914c8')} />
        <Text style={{ ...heading, marginTop: SP.md }}>{tt('review.f44f498a')}</Text>
        <NInput testID="reg-field-signer-role" value={data.signerRole} onChange={(v) => update({ signerRole: v } as Partial<T>)} placeholder={label(config.signatoryRoleHint)} />
        {config.declaration && (
          <>
            <Text style={{ ...heading, marginTop: SP.xl }}>{tt('review.8e59f44b')}</Text>
            <Text style={{ fontSize: FS.sm, color: theme.textSub, textAlign: align, lineHeight: 22 }}>{label(config.declaration)}</Text>
          </>
        )}
        <Text style={{ ...heading, marginTop: SP.xl }}>{label(config.signatureTitle)}</Text>

        <View style={{ marginBottom: SP.xl, gap: SP.md }}>
          {data.signatureData ? (
            <View style={{ alignItems: 'center', marginVertical: SP.md }}>
              <Image source={{ uri: data.signatureData }} style={{ width: 200, height: 100, resizeMode: 'contain', backgroundColor: theme.surface }} />
              <TouchableOpacity testID="reg-signature-open" onPress={() => setShowSigModal(true)} style={{ marginTop: SP.sm }}>
                <Text style={{ color: theme.primary }}>{tt('review.d904e855')}</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <TouchableOpacity testID="reg-signature-open" onPress={() => setShowSigModal(true)} style={{
              padding: SP.lg, borderWidth: 1, borderColor: theme.primary, borderRadius: R.md, alignItems: 'center', borderStyle: 'dashed', marginVertical: SP.md,
            }}>
              <Text style={{ color: theme.primary, fontWeight: FW.bold }}>{tt('review.173e3464')}</Text>
            </TouchableOpacity>
          )}
        </View>

        {config.agree && (
          <NCard style={{ marginBottom: SP.lg, backgroundColor: theme.surface2 }}>
            <NCheckbox testID="reg-agree" label={label(config.agree)} value={agreed} onChange={setAgreed} />
          </NCard>
        )}

        <NBtn testID="reg-submit" label={label(config.submitLabel)} onPress={submit} loading={loading} disabled={!!config.agree && !agreed}
          style={{ marginBottom: 50, backgroundColor: theme.success }} />
      </ScrollView>

      <ContractModal visible={showContract} onClose={() => setShowContract(false)} onAccepted={setAcceptedVersion} pricingDetails={config.contractPricing?.(data)} />
      <SignatureCanvasModal visible={showSigModal} onClose={() => setShowSigModal(false)} onOK={(sig) => update({ signatureData: sig } as Partial<T>)} />
      <OtpModal visible={showOtp} onClose={() => setShowOtp(false)} target={emailOf(data)}
        onVerify={async (code) => {
          const ok = await verifyEmailOtp(emailOf(data), code);
          if (ok) { setShowOtp(false); void send(); return true; }
          return false;
        }}
        onResend={() => sendEmailOtp(emailOf(data))
          .then(() => show(tt('review.2970be6f'), 'success'))
          .catch(() => show(tt('review.fe4e2288'), 'error'))} />
    </View>
  );
}
