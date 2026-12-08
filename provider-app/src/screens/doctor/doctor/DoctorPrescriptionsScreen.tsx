import React, { useCallback, useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import { useTheme, useLang, useToast } from '../../../context';
import { NBtn, NCard, NHeader, NScroll, NEmpty, NBadge } from '../../../components/ui';
import { SP, FS, FW } from '../../../constants';
import client from '../../../api/client';

// DOC-05: the doctor's own prescriptions (GET /prescriptions/doctor/mine — the endpoint existed and
// was already read by MedicalOrderComposer, but no screen listed them for the doctor). A prescription
// still in CREATED_BY_DOCTOR can be archived: POST /prescriptions/:id/transition { to: 'ARCHIVED' } is
// the state machine's doctor-side terminal action (PRESCRIPTION_TRANSITIONS), the revoke-equivalent.
// Sending to a pharmacy is deliberately NOT offered here: sendToPharmacy requires a specific
// pharmacy_id and the doctor app has no pharmacy directory to pick one from.
export function DoctorPrescriptionsScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t } = useLang();
  const { show } = useToast();
  const AR = lang === 'ar';
  const align = AR ? 'right' : 'left';
  const [rows, setRows] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await client.get('/prescriptions/doctor/mine');
      setRows(Array.isArray(r.data) ? r.data : (r.data?.data ?? []));
    } catch { setFailed(true); setRows([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const archive = async (id: string) => {
    setBusyId(id);
    try {
      await client.post(`/prescriptions/${id}/transition`, { to: 'ARCHIVED' });
      show(t('doctorRx.archived'), 'success');
      await load();
    } catch { show(t('doctorRx.actionFailed'), 'error'); } finally { setBusyId(null); }
  };

  const itemLine = (r: any) => {
    const items: any[] = Array.isArray(r.items) ? r.items : (Array.isArray(r.erx) ? r.erx : []);
    const names = items.map((i: any) => i?.name_en || i?.name_ar || i?.medicine_name || i?.name || '').filter(Boolean);
    return { count: items.length, names: names.slice(0, 3).join(' · ') };
  };

  return (
    <NScroll>
      <NHeader title={t('doctorRx.title')} onBack={onBack} />
      {failed && <NBtn label={t('ins.cf333076')} variant="outline" onPress={() => void load()} style={{ marginBottom: SP.md }} />}
      {rows && !failed && rows.length === 0 && <NEmpty icon="" title={t('doctorRx.empty')} />}
      {(rows ?? []).map((r) => {
        const line = itemLine(r);
        const canArchive = r.state === 'CREATED_BY_DOCTOR';
        return (
          <NCard key={r.id} style={{ marginBottom: SP.md }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: theme.text, fontWeight: FW.bold, textAlign: align }}>
                {r.createdAt ? new Date(r.createdAt).toLocaleDateString(AR ? 'ar-SA' : 'en-US') : '—'}
              </Text>
              <NBadge label={String(r.state || '')} variant={r.state === 'ARCHIVED' ? 'danger' : 'info'} />
            </View>
            {line.names ? <Text style={{ color: theme.text, fontSize: FS.sm, textAlign: align, marginTop: SP.xs }}>{line.names}</Text> : null}
            <Text style={{ color: theme.textSub, fontSize: FS.xs, textAlign: align, marginTop: SP.xs }}>
              {t('doctorRx.items', { count: line.count })}{r.diagnosis ? ` · ${r.diagnosis}` : ''}
            </Text>
            {canArchive && (
              <NBtn label={t('doctorRx.archive')} variant="outline" size="sm" full={false}
                loading={busyId === r.id} style={{ marginTop: SP.sm, paddingHorizontal: SP.lg }}
                onPress={() => void archive(r.id)} />
            )}
          </NCard>
        );
      })}
    </NScroll>
  );
}
