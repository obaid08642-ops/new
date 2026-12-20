import React, { useRef, useState } from 'react';
import { Modal, PanResponder, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';

import { Card, EmptyState, Input, Segmented } from '../../../../packages/ui-native/src';
import { Gate, Section, useConsultFormat } from '../consult/ConsultKit';
import { HealthTabs, Notice, Panel, Pill, Row, bodyOf, useRemote, useTab } from '../health/HealthKit';
import { step as scale, useScreenUi } from '../screen/ScreenKit';
import { maternityDateProblem } from '../../utils/maternityDates';
import { apiFetch } from '../../utils/api';
import { logError } from '../../utils/logger';
import { clampWeekImageZoom, doubleTapWeekImageZoom, parseMaternityContent, pinchWeekImageZoom, WEEK_IMAGE_MIN_ZOOM } from '../../utils/maternityWeek';
import { CareHero, CareScreen, PrimaryAction } from './CareKit';
import { optimizedImageUri } from '../../utils/optimizedImage';

/**
 * Maternity (board CareHub, merge map section 5): one hub with the tabs Pregnancy and Ovulation (`?tab=`) and the
 * setup form. GET /maternity/profile, POST /maternity/profile. Every figure is an estimate from the dates the reader
 * entered. Under the pregnancy week, GET /maternity/content gives the admin's entry for that week (the baby's size line, a short
 * development text and an image on the CDN; issues #849, #861) and "Read this week" (published articles tagged with the week,
 * opening /articles/[slug]). A week the admin has not filled shows an honest empty line; nothing is bundled (owner decision D).
 * The baby-growth tab has no endpoint the app reads and is not drawn.
 */

export const MATERNITY_HUB = '/maternity/hub' as Href;
export const MATERNITY_SETUP = '/maternity/maternity-setup' as Href;

interface Profile {
  profile_ready?: boolean;
  tracking_mode?: 'pregnancy' | 'cycle' | null;
  is_pregnant?: boolean;
  current_week?: number | null;
  due_date?: string;
  last_period_date?: string;
  cycle_length?: number;
  is_regular?: boolean;
}

const TABS = ['pregnancy', 'ovulation'] as const;
type Tab = (typeof TABS)[number];
const PREGNANCY_WEEKS = 40;

const addDays = (date: Date, days: number) => {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
};

/** The ovulation day, the fertile window and the next period from the last period and the recorded cycle length. */
export function cycleEstimate(profile: Profile | null) {
  if (!profile || profile.is_pregnant || !profile.last_period_date || !profile.cycle_length) return null;
  const last = new Date(profile.last_period_date);
  if (Number.isNaN(last.getTime())) return null;
  const ovulation = addDays(last, profile.cycle_length - 14);
  const elapsed = Math.floor((Date.now() - last.getTime()) / 86_400_000) + 1;
  const day = Math.min(profile.cycle_length, Math.max(1, elapsed));
  return { ovulation, start: addDays(ovulation, -5), end: addDays(ovulation, 1), next: addDays(last, profile.cycle_length), length: profile.cycle_length, day };
}

const openArticle = (slug: string) => router.push({ pathname: '/articles/[slug]', params: { slug } } as unknown as Href);


/**
 * The week image, tappable into a fullscreen viewer with pinch zoom, pan while zoomed and double-tap to toggle
 * (owner order 2026-12-13: images only, zoom/fullscreen; no 3D, no HTML). The thumbnail stays the 96 dp cover
 * slot; the viewer requests the large CDN master. Labels reuse the existing week-image and close strings.
 */
function WeekImage({ uri, label, closeLabel }: { uri: string; label: string; closeLabel: string }) {
  const { c } = useScreenUi();
  const { width, height } = useWindowDimensions();
  const [open, setOpen] = useState(false);
  const [scale, setScaleState] = useState(WEEK_IMAGE_MIN_ZOOM);
  const [offset, setOffsetState] = useState({ x: 0, y: 0 });
  const live = useRef({ scale: WEEK_IMAGE_MIN_ZOOM, offset: { x: 0, y: 0 } });
  const setScale = (next: number) => { live.current.scale = next; setScaleState(next); };
  const setOffset = (next: { x: number; y: number }) => { live.current.offset = next; setOffsetState(next); };
  const gesture = useRef({ scale: WEEK_IMAGE_MIN_ZOOM, distance: 0, x: 0, y: 0, lastTap: 0 });
  const reset = () => { setScale(WEEK_IMAGE_MIN_ZOOM); setOffset({ x: 0, y: 0 }); gesture.current = { scale: WEEK_IMAGE_MIN_ZOOM, distance: 0, x: 0, y: 0, lastTap: 0 }; };
  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) => {
        const touches = event.nativeEvent.touches;
        gesture.current.distance = touches.length === 2 ? Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY) : 0;
        gesture.current.x = live.current.offset.x;
        gesture.current.y = live.current.offset.y;
        gesture.current.scale = live.current.scale;
      },
      onPanResponderMove: (event, state) => {
        const touches = event.nativeEvent.touches;
        if (touches.length === 2) {
          const distance = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
          if (!gesture.current.distance) gesture.current.distance = distance;
          const next = pinchWeekImageZoom(gesture.current.scale, gesture.current.distance, distance);
          setScale(next);
          if (next <= WEEK_IMAGE_MIN_ZOOM) setOffset({ x: 0, y: 0 });
        } else if (live.current.scale > WEEK_IMAGE_MIN_ZOOM) {
          const limit = (Math.min(width, height) * (live.current.scale - 1)) / 2;
          setOffset({ x: Math.max(-limit, Math.min(limit, gesture.current.x + state.dx)), y: Math.max(-limit, Math.min(limit, gesture.current.y + state.dy)) });
        }
      },
      onPanResponderRelease: (event, state) => {
        gesture.current.scale = clampWeekImageZoom(live.current.scale);
        gesture.current.distance = 0;
        const now = Date.now();
        if (event.nativeEvent.touches.length === 0 && Math.abs(state.dx) < 8 && Math.abs(state.dy) < 8) {
          if (now - gesture.current.lastTap < 300) {
            const next = doubleTapWeekImageZoom(live.current.scale);
            setScale(next);
            gesture.current.scale = next;
            if (next <= WEEK_IMAGE_MIN_ZOOM) setOffset({ x: 0, y: 0 });
            gesture.current.lastTap = 0;
          } else {
            gesture.current.lastTap = now;
          }
        }
      },
    }),
  ).current;
  const side = Math.min(width, height);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => { reset(); setOpen(true); }} testID="maternity-week-image">
        <Image cachePolicy="memory-disk" source={{ uri: optimizedImageUri(uri, 96) }} accessibilityLabel={label} accessibilityIgnoresInvertColors contentFit="cover" style={{ width: 96, height: 96, borderRadius: 20, backgroundColor: c.bg.sunken }} />
      </Pressable>
      <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)} testID="maternity-week-viewer">
        <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: c.bg.inverse, alignItems: 'center', justifyContent: 'center' }} {...responder.panHandlers}>
          <Image cachePolicy="memory-disk" source={{ uri: optimizedImageUri(uri, side) }} accessibilityLabel={label} accessibilityIgnoresInvertColors contentFit="contain" style={{ width: side, height: side, transform: [{ translateX: offset.x }, { translateY: offset.y }, { scale }] }} />
          <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={() => setOpen(false)} testID="maternity-week-viewer-close" style={{ position: 'absolute', top: 48, insetInlineEnd: 20, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: c.bg.surface, paddingHorizontal: 16 }}>
            <Text style={{ color: c.text.primary, fontWeight: '700' }}>{closeLabel}</Text>
          </Pressable>
        </View>
      </Modal>
    </>
  );
}

/** The week's entry of the admin catalogue and "Read this week" (GET /maternity/content), each with an honest empty line. */
function WeekContent({ week }: { week: number }) {
  const { k, num, lang, theme, t, c, flow } = useScreenUi();
  const remote = useRemote(async () => parseMaternityContent(await apiFetch('/maternity/content'), lang), [week, lang], 'maternity:content');
  const content = remote.data;
  if (!content) {
    return remote.status === 'loading' ? null : (
      <Section title={k('care.mat.weekTitle')}>
        <Notice tone="warning" text={k('care.mat.weekUnavailable')} testID="maternity-week-unavailable" />
      </Section>
    );
  }
  const entry = content.entry;
  return (
    <>
      <Section title={k('care.mat.weekTitle')}>
        {entry ? (
          <Card theme={theme} testID="maternity-week">
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 14 }}>
              {entry.image ? <WeekImage uri={entry.image} label={k('care.mat.weekImageAlt', { week: num(entry.week) })} closeLabel={k('common.close')} /> : null}
              <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                <Text style={{ ...scale(t, 'body', 'bold'), color: c.text.primary, ...flow }}>{entry.size}</Text>
                <Text style={{ ...scale(t, 'meta', 'regular'), color: c.text.secondary, ...flow }}>{entry.development}</Text>
              </View>
            </View>
          </Card>
        ) : (
          <Notice text={k('care.mat.weekEmpty')} testID="maternity-week-empty" />
        )}
      </Section>
      <Section title={k('care.mat.readThisWeek')}>
        {content.articles.length ? (
          <Panel testID="maternity-read-this-week">
            {content.articles.map((article, index) => (
              <Row key={article.slug} icon="file-text" tone="ink" title={article.title} subtitle={article.excerpt ?? undefined} onPress={() => openArticle(article.slug)} last={index === content.articles.length - 1} testID={`maternity-article-${article.slug}`} />
            ))}
          </Panel>
        ) : (
          <Notice text={k('care.mat.readEmpty')} testID="maternity-read-empty" />
        )}
      </Section>
    </>
  );
}

const trimesterKey = (week: number) => (week <= 13 ? 'care.mat.trimester1' : week <= 27 ? 'care.mat.trimester2' : 'care.mat.trimester3');

export function MaternityHubView() {
  const { k, num } = useScreenUi();
  const fmt = useConsultFormat();
  const [tab, setTab] = useTab<Tab>(TABS, 'pregnancy');
  const remote = useRemote(async () => bodyOf<Profile>(await apiFetch('/maternity/profile')), [], 'maternity:profile');
  const profile = remote.data;
  const cycle = cycleEstimate(profile);
  const week = typeof profile?.current_week === 'number' ? profile.current_week : null;

  return (
    <CareScreen title={k('care.mat.title')} testID="maternity-hub">
      <Gate status={remote.status} onRetry={() => void remote.reload()}>
        {!profile?.profile_ready ? (
          <EmptyState icon="baby" tone="pink" title={k('care.mat.profileRequired')} body={k('care.mat.choosePath')} actionLabel={k('care.mat.openSetup')} onAction={() => router.push(MATERNITY_SETUP)} />
        ) : (
          <>
            <HealthTabs
              testID="maternity-tabs"
              tabs={[
                { key: 'pregnancy', label: k('care.mat.tabPregnancy') },
                { key: 'ovulation', label: k('care.mat.tabOvulation') },
              ]}
              value={tab}
              onChange={setTab}
            />
            {tab === 'pregnancy' ? (
              profile.is_pregnant ? (
                <>
                <CareHero
                  testID="maternity-pregnancy"
                  tone="pink"
                  ring={{ value: week ? week / PREGNANCY_WEEKS : 0, label: week ? k('care.mat.ringLabel', { week: num(week), total: num(PREGNANCY_WEEKS) }) : k('care.mat.currentWeek'), valueText: week ? num(week) : '—', caption: k('care.mat.week') }}
                  title={week ? k(trimesterKey(week)) : k('care.mat.currentWeek')}
                  lines={[k('care.mat.estimatedDueDate') + ': ' + (fmt.date(profile.due_date, true) || '—')]}
                >
                  <Pill label={k('care.mat.estimate')} tone="info" />
                </CareHero>
                {week ? <WeekContent week={week} /> : null}
                </>
              ) : (
                <EmptyState icon="baby" tone="pink" title={k('care.mat.noPregnancyTitle')} body={k('care.mat.noPregnancyBody')} actionLabel={k('care.mat.update')} onAction={() => router.push(MATERNITY_SETUP)} />
              )
            ) : cycle ? (
              <>
                <CareHero
                  testID="maternity-ovulation"
                  tone="pink"
                  ring={{ value: cycle.day / cycle.length, label: k('care.mat.dayLabel', { day: num(cycle.day), total: num(cycle.length) }), valueText: num(cycle.day), caption: k('care.mat.dayOfCycle') }}
                  title={k('care.mat.cycle')}
                  lines={[k('care.mat.days', { count: num(cycle.length) }), profile.is_regular ? k('care.mat.regular') : k('care.mat.irregular')]}
                >
                  <Pill label={k('care.mat.estimate')} tone="info" />
                </CareHero>
                <Panel>
                  <Row icon="calendar-dots" tone="pink" title={k('care.mat.estimatedOvulation')} subtitle={fmt.date(cycle.ovulation, true)} />
                  <Row icon="flower-lotus" tone="pink" title={k('care.mat.fertileWindow')} subtitle={`${fmt.date(cycle.start)} — ${fmt.date(cycle.end)}`} />
                  <Row icon="clock-counter-clockwise" tone="pink" title={k('care.mat.nextPeriod')} subtitle={fmt.date(cycle.next, true)} last />
                </Panel>
              </>
            ) : (
              <EmptyState icon="flower-lotus" tone="pink" title={k('care.mat.noCycleTitle')} body={k('care.mat.noCycleBody')} actionLabel={k('care.mat.update')} onAction={() => router.push(MATERNITY_SETUP)} />
            )}
            <Notice tone="warning" text={tab === 'pregnancy' ? k('care.mat.pregnancyNotice') : k('care.mat.cycleNotice')} />
            <Notice tone="info" text={k('care.mat.safetyNotice')} />
            <PrimaryAction variant="outline" label={k('care.mat.update')} onPress={() => router.push(MATERNITY_SETUP)} testID="maternity-update" />
          </>
        )}
      </Gate>
    </CareScreen>
  );
}

type Mode = 'pregnancy' | 'cycle';

export function MaternitySetupView() {
  const { k, theme } = useScreenUi();
  const [mode, setMode] = useState<Mode>('cycle');
  const [lmp, setLmp] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [cycleLength, setCycleLength] = useState('');
  const [regular, setRegular] = useState('true');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    if (!lmp.trim() || (mode === 'cycle' && !cycleLength.trim())) {
      setError(k('care.mat.profileRequired'));
      return;
    }
    // the dates are typed as text: a real day in year-month-day form, the last period not in the future (the due date is optional)
    const problem = maternityDateProblem(lmp, mode === 'pregnancy' ? dueDate : '');
    if (problem) {
      setError(k(problem === 'lmpFuture' ? 'care.mat.lmpFuture' : 'care.mat.dateInvalid'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const body = mode === 'pregnancy' ? { is_pregnant: true, lmp_date: lmp.trim(), ...(dueDate.trim() ? { due_date: dueDate.trim() } : {}) } : { is_pregnant: false, last_period_date: lmp.trim(), cycle_length: Number(cycleLength), is_regular: regular === 'true' };
      await apiFetch('/maternity/profile', { method: 'POST', body: JSON.stringify(body) });
      router.replace(MATERNITY_HUB);
    } catch (e) {
      logError('maternity:save', e);
      setError(k('care.mat.saveError'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <CareScreen title={k('care.mat.setup')} testID="maternity-setup" footer={<PrimaryAction label={saving ? k('care.mat.saving') : k('care.mat.save')} loading={saving} onPress={() => void save()} testID="maternity-save" />}>
      <Segmented
        label={k('care.mat.choosePath')}
        value={mode}
        onChange={(v) => setMode(v as Mode)}
        options={[
          { value: 'cycle', label: k('care.mat.cycle') },
          { value: 'pregnancy', label: k('care.mat.pregnancy') },
        ]}
        theme={theme}
      />
      <Notice tone="info" text={mode === 'pregnancy' ? k('care.mat.pregnantSetup') : k('care.mat.cycleSetup')} />
      <View style={{ gap: 12 }}>
        <Input label={k('care.mat.lmp')} value={lmp} onChange={setLmp} hint={k('care.mat.dateFormat')} theme={theme} testID="maternity-lmp" />
        {mode === 'pregnancy' ? (
          <Input label={k('care.mat.dueDate')} value={dueDate} onChange={setDueDate} theme={theme} testID="maternity-due" />
        ) : (
          <>
            <Input label={k('care.mat.cycleLength')} value={cycleLength} onChange={setCycleLength} keyboardType="number" theme={theme} testID="maternity-cycle" />
            <Segmented
              label={k('care.mat.cycleRegularity')}
              value={regular}
              onChange={setRegular}
              options={[
                { value: 'true', label: k('care.mat.regular') },
                { value: 'false', label: k('care.mat.irregular') },
              ]}
              theme={theme}
            />
          </>
        )}
      </View>
      <Notice tone="warning" text={mode === 'pregnancy' ? k('care.mat.pregnancyNotice') : k('care.mat.cycleNotice')} />
      <Notice tone="info" text={k('care.mat.notContraception')} />
      {error ? <Notice tone="danger" text={error} testID="maternity-error" /> : null}
    </CareScreen>
  );
}
