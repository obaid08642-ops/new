import React, { useCallback, useEffect, useState } from 'react';
import { View, Text } from 'react-native';
import { useTheme, useLang, useToast } from '../../../context';
import { NBtn, NCard, NHeader, NScroll, NEmpty, NBadge } from '../../../components/ui';
import { SP, FS, FW } from '../../../constants';
import client from '../../../api/client';

// DOC-05: patient renewal requests had no doctor screen at all. The inbox endpoint existed
// (GET /medical-orders/renew-requests, doctor role) and the order detail is readable by the
// issuing doctor (GET /medical-orders/:id). Acting on a request = writing the new order in the
// composer flow (medical_order_visits), the same path as any fresh order.
export function RenewRequestsScreen({ onBack, onNavigate }: { onBack: () => void; onNavigate: (s: string, p?: any) => void }) {
  const { theme } = useTheme();
  const { lang, t } = useLang();
  const { show } = useToast();
  const AR = lang === 'ar';
  const align = AR ? 'right' : 'left';
  const [rows, setRows] = useState<any[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [details, setDetails] = useState<Record<string, any>>({});

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await client.get('/medical-orders/renew-requests');
      setRows(Array.isArray(r.data) ? r.data : (r.data?.data ?? []));
    } catch { setFailed(true); setRows([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const toggle = async (orderId: string) => {
    if (open === orderId) { setOpen(null); return; }
    setOpen(orderId);
    if (!details[orderId]) {
      try {
        const r = await client.get(`/medical-orders/${orderId}`);
        setDetails((prev) => ({ ...prev, [orderId]: r.data ?? r }));
      } catch { show(t('renew.loadFailed'), 'error'); }
    }
  };

  return (
    <NScroll>
      <NHeader title={t('renew.title')} onBack={onBack} />
      {failed && <NBtn label={t('ins.cf333076')} variant="outline" onPress={() => void load()} style={{ marginBottom: SP.md }} />}
      {rows && !failed && rows.length === 0 && <NEmpty icon="" title={t('renew.empty')} />}
      {(rows ?? []).map((r) => {
        const d = details[r.order_id];
        const items: any[] = Array.isArray(d?.items) ? d.items : [];
        return (
          <NCard key={r.order_id} style={{ marginBottom: SP.md }}>
            <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ color: theme.text, fontWeight: FW.bold, textAlign: align }}>
                {r.requested_at ? new Date(r.requested_at).toLocaleString(AR ? 'ar-SA' : 'en-US') : '—'}
              </Text>
              {d ? <NBadge label={t('doctorRx.items', { count: items.length })} variant="warning" /> : null}
            </View>
            {open === r.order_id && (
              <View style={{ marginTop: SP.sm, gap: SP.xs }}>
                {items.map((i: any) => (
                  <Text key={i.id} style={{ color: theme.textSub, fontSize: FS.sm, textAlign: align }}>
                    {`${i.group || ''} · ${i.name_en || i.name_ar || i.catalog_id || ''}${i.status ? ` · ${i.status}` : ''}`}
                  </Text>
                ))}
                <NBtn label={t('renew.writeOrder')} size="sm" full={false}
                  style={{ marginTop: SP.sm, paddingHorizontal: SP.lg }}
                  onPress={() => onNavigate('medical_order_visits')} />
              </View>
            )}
            <NBtn label={open === r.order_id ? t('renew.hideDetails') : t('renew.details')} variant="outline" size="sm" full={false}
              style={{ marginTop: SP.sm, paddingHorizontal: SP.lg }}
              onPress={() => void toggle(r.order_id)} />
          </NCard>
        );
      })}
    </NScroll>
  );
}
