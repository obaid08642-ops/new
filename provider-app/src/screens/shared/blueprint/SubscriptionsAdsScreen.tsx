import { buildHeaders } from '../../../security/Security';
import { API_BASE } from '../../../constants';
import React, { useState } from 'react';
import {
 View, Text, TouchableOpacity, ScrollView, StyleSheet,
 Animated, FlatList, Dimensions, Switch, Platform, Alert, Vibration,
 ActivityIndicator, TextInput, Linking
} from 'react-native';
import { useTheme, useLang, useToast } from '../../../context';
import client from '../../../api/client';
import { useServicesCatalog } from '../../../api/catalogs';
import {
 NBtn, NCard, NInput, NBadge, NHeader, NScroll, NDivider,
 NPriceInput, NToggle, NSearch, NSecHeader, NStatCard, NAvatar,
 NSheet, NEmpty
} from '../../../components/ui';
import { I, IBg } from '../../../components/icons';
import { SP, R, FS, FW, C } from '../../../constants';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export function SubscriptionsAdsScreen({ onBack, onNavigate }: { onBack: () => void; onNavigate: (s: string) => void }) {
 const { theme } = useTheme();
 const { lang, t: tt } = useLang();
 const { show } = useToast();
 const AR = lang === 'ar';

 const [budget, setBudget] = useState('');
 const [duration, setDuration] = useState('');
 const [loading, setLoading] = useState(false);
 // No subscriptions this phase (owner 2026-12-11): this screen sells ad
 // promotion only — no subscription plan is shown, claimed or purchasable here.

 const handlePurchase = async () => {
 const b = parseInt(budget, 10);
 const d = parseInt(duration, 10);
 if (!b || b <= 0) { show(tt('rrde.ffffb898'), 'error'); return; }
 if (!d || d <= 0) { show(tt('rrde.accfef6a'), 'error'); return; }
 setLoading(true);
 try {
 await client.post('/provider/promotions', {
 title_ar: `حملة إعلانية — ميزانية ${b} ريال`,
 title_en: `Ad Campaign — SAR ${b} budget`,
 original_price: b,
 discounted_price: b,
 start_date: new Date().toISOString(),
 end_date: new Date(Date.now() + d * 24 * 60 * 60 * 1000).toISOString(),
 target_parameters: { budget_sar: b, duration_days: d },
 });
 show(tt('rrde.a1d961df'), 'success');
 onBack();
 } catch (e: any) {
 const m = e?.response?.data?.message;
 show(typeof m === 'string' ? m : (tt('rrde.c8e06c91')), 'error');
 } finally {
 setLoading(false);
 }
 };

 return (
 <View style={{ flex: 1, backgroundColor: theme.bg }}>
 <NScroll>
 <NHeader title={tt('rrde.87ae3f9c')} onBack={onBack} />
 <View style={{ padding: SP.xl, gap: SP.xl }}>
 <NSecHeader title={tt('rrde.d0a6327b')} />
 
 <NInput label={tt('rrde.52590089')} value={budget} onChange={setBudget} kbType="numeric" />
 <NInput label={tt('rrde.2a23f2f7')} value={duration} onChange={setDuration} kbType="numeric" />

 <NBtn label={tt('rrde.06b154f7')} onPress={handlePurchase} loading={loading} />

 <NDivider />

 <NBtn label={tt('rrde.fd24bd11')} variant="outline" onPress={() => onNavigate('affiliate')} />
 </View>
 </NScroll>
 </View>
 );
}

