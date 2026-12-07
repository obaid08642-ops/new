import React, { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import Constants from 'expo-constants';
import { useTheme, useLang } from '../../../context';
import { NHeader, NScroll, NCard, NEmpty } from '../../../components/ui';
import { SP, FS, FW } from '../../../constants';
import client from '../../../api/client';

/**
 * FAC-06: the facility settings "Legal" rows used to ALL open the support screen. Terms and
 * Privacy now open the real policy texts the platform serves (GET /legal/policy/:key — the same
 * endpoint the contract modal reads), and About shows the app's own real version data.
 * Policy keys are the platform's legal_policies rows: 'provider_agreement' is the terms a
 * provider accepts; 'privacy_policy' is the privacy text. A key with no published text renders
 * an honest "not available" state — never fabricated legal copy.
 */
export function LegalPolicyScreen({ policyKey, onBack }: { policyKey: string; onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t: tt } = useLang();
  const AR = lang === 'ar';
  const [loading, setLoading] = useState(true);
  const [policy, setPolicy] = useState<{ title?: string; content?: string; version?: string } | null>(null);

  useEffect(() => {
    let alive = true;
    client.get(`/legal/policy/${encodeURIComponent(policyKey)}?lang=${AR ? 'ar' : 'en'}`)
      .then((res: any) => { if (alive) setPolicy(res?.data?.content ? res.data : null); })
      .catch(() => { if (alive) setPolicy(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [policyKey, AR]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={policy?.title || tt('facilityLegal.title')} onBack={onBack} />
      <NScroll>
        {loading ? (
          <ActivityIndicator color={theme.primary} style={{ marginTop: SP.xl }} />
        ) : !policy ? (
          <NEmpty icon="document" title={tt('facilityLegal.notAvailable')} />
        ) : (
          <NCard style={{ padding: SP.lg, gap: SP.md }}>
            {policy.title ? (
              <Text style={{ fontSize: FS.md, fontWeight: FW.bold, color: theme.text, textAlign: AR ? 'right' : 'left' }}>{policy.title}</Text>
            ) : null}
            <Text style={{ fontSize: FS.sm, color: theme.text, lineHeight: 22, textAlign: AR ? 'right' : 'left' }}>{policy.content}</Text>
            {policy.version ? (
              <Text style={{ fontSize: FS.xs, color: theme.textSub, textAlign: AR ? 'right' : 'left' }}>
                {tt('facilityLegal.version')}: {policy.version}
              </Text>
            ) : null}
          </NCard>
        )}
      </NScroll>
    </View>
  );
}

/** About: only data the app itself carries (name + version from the Expo config) — no invented text. */
export function AboutAppScreen({ onBack }: { onBack: () => void }) {
  const { theme } = useTheme();
  const { lang, t: tt } = useLang();
  const AR = lang === 'ar';
  const name = Constants.expoConfig?.name || 'Nabd Plus Provider';
  const version = Constants.expoConfig?.version || '—';
  const build = (Constants as any).nativeBuildVersion || '—';
  const row = (label: string, value: string) => (
    <View style={{ flexDirection: AR ? 'row-reverse' : 'row', justifyContent: 'space-between', paddingVertical: SP.sm }}>
      <Text style={{ fontSize: FS.sm, color: theme.textSub }}>{label}</Text>
      <Text style={{ fontSize: FS.sm, fontWeight: FW.semi, color: theme.text }}>{value}</Text>
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <NHeader title={tt('facilityLegal.about')} onBack={onBack} />
      <NScroll>
        <NCard style={{ padding: SP.lg }}>
          {row(tt('facilityLegal.appName'), name)}
          {row(tt('facilityLegal.version'), version)}
          {row(tt('facilityLegal.build'), String(build))}
        </NCard>
      </NScroll>
    </View>
  );
}
