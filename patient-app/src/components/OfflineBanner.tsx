import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Animated } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import NetInfo from '@react-native-community/netinfo';
import { useScreenUi } from './screen/ScreenKit';

/**
 * Global connectivity banner — shows a slim banner when offline and a brief
 * "back online" confirmation on recovery. Mount once in the root layout.
 */
export default function OfflineBanner() {
  const insets = useSafeAreaInsets();
  const { c, k } = useScreenUi();
  const [offline, setOffline] = useState(false);
  const [justBack, setJustBack] = useState(false);
  const anim = useState(() => new Animated.Value(0))[0];

  useEffect(() => {
    const unsub = NetInfo.addEventListener((state) => {
      const isOff = !(state.isConnected ?? true);
      setOffline((prev) => {
        if (prev && !isOff) {
          setJustBack(true);
          setTimeout(() => setJustBack(false), 2500);
        }
        return isOff;
      });
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    Animated.timing(anim, { toValue: offline || justBack ? 1 : 0, duration: 250, useNativeDriver: true }).start();
  }, [offline, justBack, anim]);

  if (!offline && !justBack) return null;

  return (
    <Animated.View
      style={[
        styles.banner,
        { backgroundColor: offline ? c.status.danger.bg : c.status.success.bg, paddingTop: insets.top + 12, transform: [{ translateY: anim.interpolate({ inputRange: [0, 1], outputRange: [-48, 0] }) }] },
      ]}
      pointerEvents="none"
    >
      <Text style={[styles.text, { color: offline ? c.status.danger.fg : c.status.success.fg }]}>
        {offline ? k('offline.banner.offline') : k('offline.banner.back')}
      </Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute', top: 0, start: 0, end: 0, zIndex: 999,
    // paddingTop is set inline from useSafeAreaInsets (notch / Dynamic Island height varies by device).
    paddingBottom: 10, alignItems: 'center',
  },
  text: { fontFamily: 'ReadexPro-700', fontSize: 12 },
});
