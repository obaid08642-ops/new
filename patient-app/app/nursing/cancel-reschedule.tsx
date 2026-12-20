import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';

import { Button, Card, FIcon } from '../../../packages/ui-native/src';
import { DayStrip, SlotGrid, slotsEmptyKey, useDays } from '../../src/components/consult/ConsultBooking';
import { ConsultScreen, Gate, Section, useConsultFormat, type GateStatus } from '../../src/components/consult/ConsultKit';
import { step as scale, useScreenUi } from '../../src/components/screen/ScreenKit';
import { showLocalizedAlert } from '../../src/components/LocalizedAlert';
import { apiFetch } from '../../src/utils/api';
import { isOffline } from '../../src/utils/isOffline';
import { logError } from '../../src/utils/logger';
import { pickLocalized } from '../../src/utils/localize';
import { riyadhWall } from '../../src/utils/riyadh';

/**
 * Cancel or reschedule a nursing visit (audit5 F-06) — the consultations flow's pattern on the unified surface:
 * cancelling is POST /unified-bookings/nursing/:id/cancel with the reason, rescheduling is
 * PATCH /unified-bookings/nursing/:id/reschedule with a new time from the nurse's own slots
 * (GET /home-care/providers/:id/slots, the list the booking flow uses). Both routes are @RequireIdempotency;
 * apiFetch attaches a fresh Idempotency-Key to every mutating call that does not carry one.
 * The visit itself is GET /nursing/visits/:id. Actions show only while the visit state allows them:
 * the server refuses a cancel of a completed visit and a reschedule of a completed/cancelled one, and
 * once the nurse is on the way the visit can no longer be moved from here.
 */

/** The reasons the patient can pick; the server stores the Arabic text of the chosen one, as the consultations flow does. */
const CANCEL_REASONS = [
  { id: 'emergency', stored: 'ارتباط طارئ' }, // i18n-ok: the reason as stored on the server, not shown to the user
  { id: 'better', stored: 'تحسّنت صحتي' }, // i18n-ok: stored value
  { id: 'nurse', stored: 'أريد تغيير الممرضة' }, // i18n-ok: stored value
  { id: 'time', stored: 'الوقت لا يناسبني' }, // i18n-ok: stored value
  { id: 'payment', stored: 'مشكلة في الدفع' }, // i18n-ok: stored value
  { id: 'other', stored: 'سبب آخر' }, // i18n-ok: stored value
] as const;

/** States in which the visit is over or the nurse is already travelling: no cancel, no reschedule. */
const CLOSED_STATES = ['COMPLETED', 'CANCELLED', 'ESCALATED_EMERGENCY'];
const TRAVELLING_STATES = ['IN_TRANSIT', 'EN_ROUTE', 'ARRIVED', 'NURSE_ARRIVED', 'IN_PROGRESS', 'CARE_IN_PROGRESS', 'CARE_STARTED'];

interface Visit {
  id?: string;
  state?: string;
  status?: string;
  provider_id?: string;
  scheduled_at?: string;
  service_name_ar?: string;
  service_name_en?: string;
}
interface Slot {
  start?: string;
  available?: boolean;
}

export default function NursingCancelRescheduleScreen() {
  const { theme, t, c, flow, k } = useScreenUi();
  const { date, clock } = useConsultFormat();
  const params = useLocalSearchParams();
  const bookingId = String(params.bookingId || params.visitId || params.id || '');

  const [mode, setMode] = useState<'choose' | 'cancel' | 'reschedule'>('choose');
  const [visit, setVisit] = useState<Visit | null>(null);
  const [status, setStatus] = useState<GateStatus>('loading');
  const [selectedReason, setSelectedReason] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const days = useDays(7, true);
  const [dayIndex, setDayIndex] = useState(0);
  const selectedDate = days[dayIndex]?.iso ?? '';
  const [slotList, setSlotList] = useState<Slot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsReason, setSlotsReason] = useState<string | null>(null);
  const [selectedTime, setSelectedTime] = useState<string | null>(null);

  const loadVisit = useCallback(async () => {
    if (!bookingId) {
      setStatus('missing');
      return;
    }
    setStatus('loading');
    try {
      const data = await apiFetch<Visit & { data?: Visit }>(`/nursing/visits/${encodeURIComponent(bookingId)}`);
      setVisit(data?.data || data);
      setStatus('ready');
    } catch (e) {
      logError('nursing:cancel-reschedule', e);
      setStatus((await isOffline()) ? 'offline' : 'error');
    }
  }, [bookingId]);

  useEffect(() => {
    void loadVisit();
  }, [loadVisit]);

  const state = String(visit?.state ?? visit?.status ?? '').toUpperCase();
  const canCancel = Boolean(visit) && !CLOSED_STATES.includes(state) && !TRAVELLING_STATES.includes(state);
  const canReschedule = canCancel && Boolean(visit?.provider_id);

  // The nurse's free times for the chosen day, the same list the booking flow offers.
  useEffect(() => {
    if (mode !== 'reschedule' || !visit?.provider_id || !selectedDate) return;
    let active = true;
    setSlotsLoading(true);
    setSelectedTime(null);
    setSlotList([]);
    setSlotsReason(null);
    apiFetch<{ slots?: Slot[]; reason?: string }>(`/home-care/providers/${encodeURIComponent(String(visit.provider_id))}/slots?date=${selectedDate}`)
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.slots) ? res.slots.filter((x) => typeof x?.start === 'string') : [];
        setSlotList(list);
        setSelectedTime(list.find((x) => x.available !== false)?.start ?? null);
        setSlotsReason(res?.reason || null);
      })
      .catch((err) => {
        logError('nursing:cancel-reschedule:slots', err);
        if (active) setSlotsReason('error');
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, visit?.provider_id, selectedDate]);

  const slots = slotList.map((x) => ({ id: String(x.start), label: clock(riyadhWall(String(x.start)), 'UTC'), available: x.available !== false }));

  const handleAction = async () => {
    if (!bookingId) return;
    setIsLoading(true);
    try {
      if (mode === 'cancel') {
        const reason = CANCEL_REASONS.find((r) => r.id === selectedReason)?.stored ?? '';
        await apiFetch(`/unified-bookings/nursing/${encodeURIComponent(bookingId)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) });
        showLocalizedAlert(k('consult.cancel.doneTitle'), k('nur.cancel.doneBody'), [{ text: k('consult.ok'), onPress: () => router.replace('/nursing/visits' as Href) }]);
      } else {
        if (!selectedTime) {
          showLocalizedAlert(k('consult.cancel.failedTitle'), k('consult.cancel.pickSlot'));
          return;
        }
        await apiFetch(`/unified-bookings/nursing/${encodeURIComponent(bookingId)}/reschedule`, { method: 'PATCH', body: JSON.stringify({ scheduled_at: new Date(selectedTime).toISOString() }) });
        showLocalizedAlert(k('consult.cancel.rescheduledTitle'), k('consult.cancel.rescheduledBody'), [{ text: k('consult.ok'), onPress: () => router.replace('/nursing/visits' as Href) }]);
      }
    } catch (e) {
      // never the server's raw code or English message
      showLocalizedAlert(k('consult.cancel.failedTitle'), k('consult.cancel.failedBody'));
    } finally {
      setIsLoading(false);
    }
  };

  const title = mode === 'cancel' ? k('consult.cancel.reasonTitle') : mode === 'reschedule' ? k('consult.cancel.newSlot') : k('nur.cancel.title');
  const back = mode === 'choose' ? undefined : () => setMode('choose');
  const scheduledAt = visit?.scheduled_at ? new Date(visit.scheduled_at) : null;
  const when = scheduledAt ? `${date(scheduledAt, true)} · ${clock(scheduledAt)}` : '';
  const serviceName = pickLocalized(String(visit?.service_name_ar ?? ''), String(visit?.service_name_en ?? '')) || k('nur.visits.fallbackTitle');

  const footer =
    status !== 'ready' ? undefined : mode === 'cancel' ? (
      <Button label={isLoading ? k('consult.cancel.cancelling') : k('consult.cancel.confirm')} variant="danger" size="lg" fullWidth disabled={!selectedReason || isLoading} loading={isLoading} onPress={() => void handleAction()} theme={theme} testID="nursing-cancel-confirm" />
    ) : mode === 'reschedule' ? (
      <Button label={isLoading ? k('consult.cancel.rescheduling') : k('consult.cancel.confirmNew')} size="lg" fullWidth disabled={!selectedTime || isLoading} loading={isLoading} onPress={() => void handleAction()} theme={theme} testID="nursing-reschedule-confirm" />
    ) : undefined;

  return (
    <ConsultScreen title={title} onBack={back} footer={footer} testID="nursing-cancel-reschedule-screen">
      <Gate status={status} onRetry={() => void loadVisit()} missingTitle={k('nur.cancel.notAvailable')}>
        {mode === 'choose' ? (
          <>
            <Card theme={theme}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <FIcon icon="first-aid-kit" tone="blue" size={44} theme={theme} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ ...scale(t, 'bodyStrong', 'bold'), color: c.text.primary, ...flow }}>{serviceName}</Text>
                  {when ? <Text style={{ ...scale(t, 'meta', 'regular'), color: c.text.secondary, ...flow }}>{when}</Text> : null}
                </View>
              </View>
            </Card>
            {canReschedule ? <Button label={k('consult.cancel.reschedule')} size="lg" fullWidth startIcon="calendar-dots" onPress={() => setMode('reschedule')} theme={theme} testID="nursing-choose-reschedule" /> : null}
            {canCancel ? <Button label={k('consult.cancel.cancelAppt')} variant="outline" size="md" fullWidth onPress={() => setMode('cancel')} theme={theme} testID="nursing-choose-cancel" /> : null}
            {!canCancel && !canReschedule ? (
              <Card theme={theme}>
                <Text style={{ ...scale(t, 'small', 'regular'), color: c.text.secondary, ...flow }}>{k('nur.cancel.notAvailable')}</Text>
              </Card>
            ) : null}
          </>
        ) : mode === 'cancel' ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={k('consult.cancel.reasonTitle')} style={{ gap: 8 }}>
            {CANCEL_REASONS.map((r) => {
              const on = selectedReason === r.id;
              return (
                <Pressable key={r.id} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={k(`nur.cancel.reason.${r.id}`)} onPress={() => setSelectedReason(r.id)} style={{ minHeight: 52, borderRadius: 18, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.bg.surface, borderWidth: on ? 2 : 1, borderColor: on ? c.status.danger.fg : c.border.hairline }}>
                  <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? c.status.danger.fg : c.border.strong, alignItems: 'center', justifyContent: 'center' }}>
                    {on ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.status.danger.fg }} /> : null}
                  </View>
                  <Text style={{ ...scale(t, 'small', 'medium'), color: c.text.primary, flex: 1, ...flow }}>{k(`nur.cancel.reason.${r.id}`)}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Section>
            <Text accessibilityRole="header" style={{ ...scale(t, 'h4'), color: c.text.primary, ...flow }}>{k('consult.book.day')}</Text>
            <DayStrip days={days} value={dayIndex} onChange={setDayIndex} label={k('consult.book.day')} />
            <Text accessibilityRole="header" style={{ ...scale(t, 'h4'), color: c.text.primary, ...flow }}>{k('consult.book.times')}</Text>
            <SlotGrid loading={slotsLoading} value={selectedTime} onChange={setSelectedTime} emptyText={k(slotsEmptyKey(slotsReason))} slots={slots} />
          </Section>
        )}
      </Gate>
    </ConsultScreen>
  );
}
