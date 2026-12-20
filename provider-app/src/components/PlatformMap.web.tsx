import React, { forwardRef, useImperativeHandle } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLang } from '../context';
import { tokens } from '../theme/tokens';

type MapProps = { style?: any; children?: React.ReactNode; initialRegion?: any; onPress?: (event: any) => void };

const PlatformMap = forwardRef<any, MapProps>(({ style, children }, ref) => {
  const { t } = useLang();
  useImperativeHandle(ref, () => ({ animateToRegion: () => undefined }));
  return <View style={[styles.container, style]}><Text style={styles.text}>{t('map.webFallbackNotice')}</Text>{children}</View>;
});
PlatformMap.displayName = 'PlatformMap';

export const Marker = (_props: any) => null;
export const Circle = (_props: any) => null;
export default PlatformMap;

const styles = StyleSheet.create({ container: { alignItems: 'center', justifyContent: 'center', backgroundColor: tokens.background }, text: { color: tokens.textSecondary, fontSize: 13, textAlign: 'center', padding: 16 } });
