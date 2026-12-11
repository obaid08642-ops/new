import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, type Href } from 'expo-router';

import { Button, EmptyState, FIcon, Radio, Segmented } from '../../../packages/ui-native/src';
import { ConsultScreen, Gate, Section } from '../../src/components/consult/ConsultKit';
import { Block } from '../../src/components/diagnostics/DiagKit';
import { RefundPolicyTick } from '../../src/components/legal/RefundPolicyTick';
import { TelehealthConsentSheet, isTelehealthConsentRefusal } from '../../src/components/legal/TelehealthConsent';
import { step as scale, useScreenUi } from '../../src/components/screen/ScreenKit';
import { fetchPublicList } from '../../src/utils/publicCache';
import { isOffline } from '../../src/utils/isOffline';
import { logError } from '../../src/utils/logger';
import { pickLocalized } from '../../src/utils/localize';
import {
  cancelInstant, chooseFallback, clock, discussErrorKey, fetchAvailableDoctors, getInstant, secondsLeft, startInstant,
  type AvailableDoctor, type InstantMode, type InstantRequest,
} from '../../src/utils/orderingDiscuss';
import { useOrderingContext } from '../../src/utils/useOrderingContext';

interface Specialty { slug?: string; name_ar?: string; name_en?: string; count?: number }

/**
 * "Consult now" (owner 2026-12-11, the patient-app half of the web entry): pick a specialty and a mode, see the
 * doctors available NOW in your own market (GET /consultations/instant/available) and choose one — no auto-assign.
 * Only the chosen doctor is notified (POST /consultations/instant with doctor_id); if they went offline meanwhile
 * the server refuses with instant_doctor_unavailable and the list reloads, never a silent substitution. Telehealth
 * consent (D-38) is asked before the request is created; nothing is charged before the doctor accepts.
 */
export default function InstantConsultScreen() {
  const { theme, t, c, k, num, flow, lang } = useScreenUi();
  const ctx = useOrderingContext('home');
  const members = ctx.profile?.members ?? [];

  const [specs, setSpecs] = useState<Specialty[]>([]);
  const [specStatus, setSpecStatus] = useState<'loading' | 'ready' | 'error' | 'offline'>('loading');
  const [slug, setSlug] = useState('');
  const [mode, setMode] = useState<InstantMode>('video');
  const [memberId, setMemberId] = useState('');
  const [doctors, setDoctors] = useState<AvailableDoctor[]>([]);
  const [docStatus, setDocStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [doctorId, setDoctorId] = useState('');
  const [req, setReq] = useState<InstantRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const [refundAgreed, setRefundAgreed] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [errorKey, setErrorKey] = useState('');
  const [now, setNow] = useState(Date.now());
  const reqId = useRef<string | null>(null);

  const loadSpecs = useCallback(async () => {
    setSpecStatus('loading');
    try {
      const res = await fetchPublicList<Specialty[] | { data?: Specialty[] }>('/care/specialties');
      const list = Array.isArray(res) ? res : res?.data;
      setSpecs((Array.isArray(list) ? list : []).filter((s) => typeof s?.slug === 'string' && s.slug !== ''));
      setSpecStatus('ready');
    } catch (e) {
      logError('instant:specialties', e);
      setSpecStatus((await isOffline()) ? 'offline' : 'error');
    }
  }, []);
  useEffect(() => { void loadSpecs(); }, [loadSpecs]);

  const loadDoctors = useCallback(async (specialty: string, m: InstantMode) => {
    if (!specialty) { setDoctors([]); setDocStatus('idle'); return; }
    setDocStatus('loading');
    try {
      const list = await fetchAvailableDoctors(specialty, m);
      setDoctors(list);
      // a stale choice (doctor no longer listed) is dropped, never sent
      setDoctorId((prev) => (list.some((d) => d.doctorId === prev) ? prev : ''));
      setDocStatus('ready');
    } catch (e) {
      logError('instant:available', e);
      setDoctors([]);
      setDoctorId('');
      setDocStatus('error');
    }
  }, []);
  useEffect(() => { void loadDoctors(slug, mode); }, [slug, mode, loadDoctors]);

  const broadcasting = req?.status === 'broadcasting';
  useEffect(() => {
    if (!broadcasting) return undefined;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => {
      const id = reqId.current;
      if (id) void getInstant(id).then(setReq).catch((e) => logError('instant:poll', e));
    }, 3000);
    return () => { clearInterval(tick); clearInterval(poll); };
  }, [broadcasting]);

  async function start() {
    if (busy || !slug || !doctorId || !refundAgreed) return;
    setBusy(true);
    setErrorKey('');
    try {
      const r = await startInstant({
        specialty: slug, mode, doctor_id: doctorId, refund_policy_accepted: true,
        ...(memberId ? { family_member_id: memberId } : {}),
      });
      reqId.current = r.id;
      setReq(r);
      setNow(Date.now());
    } catch (e) {
      logError('instant:start', e);
      if (isTelehealthConsentRefusal(e)) {
        setConsentOpen(true);
      } else {
        setErrorKey(discussErrorKey(e));
        if (String((e as { message?: unknown } | null)?.message ?? e).includes('instant_doctor_unavailable')) {
          setDoctorId('');
          void loadDoctors(slug, mode);
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    const id = reqId.current;
    if (busy || !id) return;
    setBusy(true);
    setErrorKey('');
    try {
      setReq(await cancelInstant(id));
    } catch (e) {
      logError('instant:cancel', e);
      setErrorKey(discussErrorKey(e));
    } finally {
      setBusy(false);
    }
  }

  async function answerFallback() {
    const id = reqId.current;
    if (busy || !id) return;
    setBusy(true);
    setErrorKey('');
    try {
      setReq(await chooseFallback(id, 'earliest_slot'));
    } catch (e) {
      logError('instant:fallback', e);
      setErrorKey(discussErrorKey(e));
    } finally {
      setBusy(false);
    }
  }

  const body = (text: string) => <Text style={{ ...scale(t, 'small', 'regular'), lineHeight: 22, color: c.text.secondary, ...flow }}>{text}</Text>;
  const problem = errorKey ? <Text accessibilityRole="alert" style={{ ...scale(t, 'small', 'bold'), color: c.status.danger.fg, ...flow }}>{k(errorKey)}</Text> : null;
  const doctorLabel = (d: AvailableDoctor) => {
    const parts = [pickLocalized(d.nameAr, d.nameEn) || d.doctorId];
    if (d.degree) parts.push(d.degree);
    if (d.ratingAvg !== null) parts.push(k('instant.rating', { r: num(d.ratingAvg, { maximumFractionDigits: 1 }) }));
    if (d.price !== null) parts.push(k('instant.price', { p: num(d.price), cur: d.currency ?? '' }).trim());
    return parts.join(' · ');
  };

  let content: React.ReactNode;
  if (req?.status === 'broadcasting') {
    content = (
      <>
        <Block>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <FIcon icon="video-camera" tone="blue" size={56} theme={theme} />
            <Text accessibilityRole="header" style={{ ...scale(t, 'h3'), color: c.text.primary, textAlign: 'center' }}>{k('instant.waitTitle')}</Text>
            <Text accessibilityLiveRegion="polite" accessibilityLabel={k('ordering.res.waitLeft', { t: clock(secondsLeft(req, now)) })} style={{ ...scale(t, 'h2'), color: c.text.primary }}>{clock(secondsLeft(req, now))}</Text>
            {body(k('instant.waitBody'))}
            {req.paymentStatus === 'not_charged' ? body(k('ordering.res.notCharged')) : null}
          </View>
        </Block>
        {problem}
        <Button theme={theme} variant="outline" size="lg" fullWidth label={k('ordering.res.cancel')} loading={busy} onPress={() => void cancel()} testID="instant-cancel" />
      </>
    );
  } else if (req?.status === 'accepted') {
    content = (
      <>
        <Block>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <FIcon icon="check-circle" tone="mint" size={56} theme={theme} />
            <Text accessibilityRole="header" style={{ ...scale(t, 'h3'), color: c.text.primary, textAlign: 'center' }}>{k('ordering.res.acceptedTitle')}</Text>
            {body(k('instant.acceptedBody'))}
          </View>
        </Block>
        {req.appointmentId ? (
          <Button theme={theme} size="lg" fullWidth label={k('ordering.res.openRoom')} onPress={() => router.replace({ pathname: '/consultations/appointment-detail', params: { appointmentId: req.appointmentId as string } } as unknown as Href)} testID="instant-open" />
        ) : null}
      </>
    );
  } else if (req?.status === 'expired' || req?.status === 'cancelled') {
    const expired = req.status === 'expired';
    const slot = expired ? req.fallback?.earliestSlot ?? null : null;
    const slotWhen = slot ? new Intl.DateTimeFormat(lang, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(slot.startsAt)) : null;
    content = (
      <>
        <Block>
          <View style={{ alignItems: 'center', gap: 10 }}>
            <FIcon icon="warning" tone="blue" size={56} theme={theme} />
            <Text accessibilityRole="header" style={{ ...scale(t, 'h3'), color: c.text.primary, textAlign: 'center' }}>{expired ? k('instant.expiredTitle') : k('ordering.res.cancelledTitle')}</Text>
            {req.paymentStatus === 'not_charged' ? body(k('ordering.res.notCharged')) : null}
            {slotWhen ? body(k('ordering.res.earliestAt', { when: slotWhen })) : null}
          </View>
        </Block>
        {problem}
        {expired && req.fallback?.options.includes('earliest_slot') ? (
          <Button theme={theme} size="lg" fullWidth label={k('ordering.res.bookSlot')} loading={busy} onPress={slot ? () => void answerFallback() : () => router.push('/consultations/specialty-select' as Href)} testID="instant-slot" />
        ) : null}
        <Button theme={theme} size="lg" fullWidth variant="outline" label={k('ordering.res.tryAgain')} onPress={() => { setReq(null); reqId.current = null; void loadDoctors(slug, mode); }} testID="instant-again" />
      </>
    );
  } else {
    content = (
      <>
        <Block>{body(k('instant.body'))}</Block>
        <Section title={k('ordering.res.secSpecialty')}>
          <Gate status={specStatus} onRetry={() => void loadSpecs()} errorTitle={k('ordering.res.errGeneric')}>
            {specs.length === 0 ? (
              <EmptyState icon="stethoscope" tone="blue" title={k('consult.spec.empty')} theme={theme} />
            ) : (
              <View>
                {specs.map((s, i) => (
                  <Radio key={s.slug} theme={theme} direction={undefined} label={pickLocalized(s.name_ar, s.name_en) || String(s.slug)} selected={slug === s.slug} onChange={() => setSlug(String(s.slug))} divider={i < specs.length - 1} />
                ))}
              </View>
            )}
          </Gate>
        </Section>
        <Segmented theme={theme} label={k('ordering.res.secMode')} value={mode} onChange={(v) => setMode(v === 'audio' ? 'audio' : 'video')} options={[{ value: 'video', label: k('ordering.res.modeVideo') }, { value: 'audio', label: k('ordering.res.modeAudio') }]} />
        {slug ? (
          <Section title={k('instant.secDoctors')}>
            {docStatus === 'loading' ? body(k('instant.loadingDoctors')) : null}
            {docStatus === 'error' ? (
              <>
                {body(k('ordering.res.errGeneric'))}
                <Button theme={theme} variant="outline" size="lg" fullWidth label={k('ordering.res.tryAgain')} onPress={() => void loadDoctors(slug, mode)} testID="instant-retry-doctors" />
              </>
            ) : null}
            {docStatus === 'ready' && doctors.length === 0 ? (
              <>
                <EmptyState icon="stethoscope" tone="blue" title={k('instant.noneAvailable')} theme={theme} />
                <Button theme={theme} variant="outline" size="lg" fullWidth label={k('instant.browseDoctors')} onPress={() => router.push('/consultations/specialty-select' as Href)} testID="instant-browse" />
              </>
            ) : null}
            {docStatus === 'ready' && doctors.length > 0 ? (
              <View>
                {doctors.map((d, i) => (
                  <Radio key={d.doctorId} theme={theme} direction={undefined} label={doctorLabel(d)} selected={doctorId === d.doctorId} onChange={() => setDoctorId(d.doctorId)} divider={i < doctors.length - 1} />
                ))}
              </View>
            ) : null}
          </Section>
        ) : null}
        {members.length > 0 ? (
          <Segmented theme={theme} label={k('ordering.ctx.lblWho')} value={memberId} onChange={setMemberId} options={[{ value: '', label: k('ordering.ctx.valMe') }, ...members.map((m) => ({ value: m.id, label: m.name }))]} />
        ) : null}
        {body(k('ordering.res.notChargedFirst'))}
        {problem}
        <RefundPolicyTick service="consultation" checked={refundAgreed} onChange={setRefundAgreed} />
        <Button theme={theme} size="lg" fullWidth label={k('instant.start')} loading={busy} disabled={!slug || !doctorId || !refundAgreed} onPress={() => void start()} testID="instant-start" />
      </>
    );
  }

  return (
    <ConsultScreen testID="instant-consult" title={k('instant.title')} onBack={() => router.back()}>
      {content}
      <TelehealthConsentSheet
        open={consentOpen}
        onClose={() => setConsentOpen(false)}
        onAccepted={() => { setConsentOpen(false); void start(); }}
      />
    </ConsultScreen>
  );
}
