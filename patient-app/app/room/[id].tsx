import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams, router, Stack } from 'expo-router';
import { useAppSelector } from '@/store/hooks';

import { ErrorState } from '../../../packages/ui-native/src';
import { CallButton, CallIdentity, useCallUi } from '../../src/components/consult/CallKit';
import { step as scale } from '../../src/components/screen/ScreenKit';
import { TelehealthConsentSheet, isTelehealthConsentRefusal } from '../../src/components/legal/TelehealthConsent';
import { apiFetch } from '../../src/utils/api';
import { logError } from '../../src/utils/logger';
import { ensureLiveKitGlobals, startCallAudio, stopCallAudio } from '../../src/calls/livekitNative';

/**
 * Call room — no board (owner decision, 2026-10-04): the layout stays (the other side full screen, a small picture of
 * yourself, mute / end / camera), drawn with the dark tokens and labelled controls. The token is POST /calls/:id/join and
 * the room is LiveKit's, exactly as before.
 */

interface Participant {
  identity: string;
  setMicrophoneEnabled: (on: boolean) => unknown;
  setCameraEnabled: (on: boolean) => unknown;
}
interface TrackRef {
  participant: { identity: string };
}
type NativeView = React.ComponentType<Record<string, unknown>> | null;

// @livekit/react-native is a NATIVE module — absent in Expo Go. A static
// import crashes module evaluation so the default export never registers
// (Metro: "missing the required default export"). Load defensively.
let LiveKitRoom: NativeView = null;
let VideoTrack: NativeView = null;
let useTracks: (sources: unknown[]) => TrackRef[] = () => [];
let useLocalParticipant: () => { localParticipant: Participant | null } = () => ({ localParticipant: null });
let CameraSource: unknown = 'camera';
let LIVEKIT_NATIVE_OK = false;
try {
  const lk = require('@livekit/react-native'); // eslint-disable-line @typescript-eslint/no-require-imports
  LiveKitRoom = lk.LiveKitRoom;
  VideoTrack = lk.VideoTrack;
  useTracks = lk.useTracks;
  useLocalParticipant = lk.useLocalParticipant;
  // CameraSource stays 'camera' (the value of livekit-client's Track.Source.Camera): a require('livekit-client') here made Metro bundle the library a second time (CommonJS next to the ES module the video call imports)
  LIVEKIT_NATIVE_OK = !!LiveKitRoom;
} catch {
  LIVEKIT_NATIVE_OK = false;
}

// WebRTC globals before the first LiveKitRoom connects (livekit-client needs them on a native build)
ensureLiveKitGlobals();

// Set up server URL (can be from env)
const liveKitUrl = process.env.EXPO_PUBLIC_LIVEKIT_URL || 'wss://live.nabd.plus';

const ActiveCallView = ({ onEndCall }: { onEndCall: () => void }) => {
  const insets = useSafeAreaInsets();
  const { c, k } = useCallUi();
  const { localParticipant } = useLocalParticipant();
  const tracks = useTracks([CameraSource]);

  // Get remote video tracks
  const remoteVideoTracks = tracks.filter((tr) => tr.participant.identity !== localParticipant?.identity);
  // Get local video track
  const localVideoTrack = tracks.find((tr) => tr.participant.identity === localParticipant?.identity);

  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOff, setIsCameraOff] = useState(false);

  const toggleMic = () => {
    const enabled = !isMuted;
    void localParticipant?.setMicrophoneEnabled(!enabled);
    setIsMuted(enabled);
  };

  const toggleCamera = () => {
    const enabled = !isCameraOff;
    void localParticipant?.setCameraEnabled(!enabled);
    setIsCameraOff(enabled);
  };

  const Video = VideoTrack;
  return (
    <View style={{ flex: 1 }}>
      {/* Remote Participant Video (Full Screen) */}
      <View style={{ flex: 1, backgroundColor: c.bg.canvas }}>
        {remoteVideoTracks.length > 0 && Video ? (
          <Video trackRef={remoteVideoTracks[0]} style={StyleSheet.absoluteFill} />
        ) : (
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 }}>
            <ActivityIndicator accessibilityLabel={k('consult.loading')} size="large" color={c.text.primary} />
            <CallIdentity name="" line={k('consult.call.waitingDoctor')} />
          </View>
        )}
      </View>

      {/* Local Participant Video (PiP) */}
      <View style={{ position: 'absolute', top: insets.top + 8, end: 20, width: 110, height: 150, borderRadius: 14, backgroundColor: c.bg.elevated, overflow: 'hidden', borderWidth: 2, borderColor: c.border.strong }}>
        {localVideoTrack && !isCameraOff && Video ? <Video trackRef={localVideoTrack} style={StyleSheet.absoluteFill} /> : null}
      </View>

      {/* Call Controls */}
      <View style={{ position: 'absolute', bottom: insets.bottom + 16, start: 0, end: 0, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, paddingHorizontal: 16 }}>
        <CallButton label={isMuted ? k('consult.call.unmute') : k('consult.call.mute')} active={!isMuted} onPress={toggleMic} testID="room-mic" />
        <CallButton label={k('consult.call.end')} tone="danger" onPress={onEndCall} testID="room-end" />
        <CallButton label={isCameraOff ? k('consult.call.cameraOn') : k('consult.call.cameraOff')} active={!isCameraOff} onPress={toggleCamera} testID="room-camera" />
      </View>
    </View>
  );
};

export default function RoomScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { tk, c, k } = useCallUi();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // the server refuses the join until the patient has accepted the current telehealth consent (D-38): the sheet is shown, then the join is tried again
  const [consentAsked, setConsentAsked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const user = useAppSelector((state) => state.auth.user);

  // the audio session lives as long as the room screen (voice routing, no silence in the background)
  useEffect(() => {
    void startCallAudio();
    return () => { void stopCallAudio(); };
  }, []);

  useEffect(() => {
    if (!LIVEKIT_NATIVE_OK) {
      setError(k('consult.call.needsBuild'));
      return;
    }
    // Fetch LiveKit token from backend
    const fetchToken = async () => {
      try {
        if (!user) throw new Error('User not authenticated');
        const response = await apiFetch<{ token?: string; data?: { token?: string } }>(`/calls/${id}/join`, { method: 'POST', body: '{}' });
        const joined = response?.data || response;
        if (!joined?.token) throw new Error('call_token_missing');
        setToken(joined.token);
      } catch (err) {
        if (isTelehealthConsentRefusal(err)) {
          setConsentAsked(true);
          return;
        }
        logError('room:get-token', err);
        setError(k('consult.call.joinFailed'));
      }
    };

    if (id) void fetchToken();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, user, attempt]);

  const handleDisconnect = () => {
    router.back();
  };

  const shell = { flex: 1, backgroundColor: c.bg.canvas, justifyContent: 'center', alignItems: 'center', padding: 24 } as const;

  if (consentAsked) {
    return (
      <View style={shell}>
        <TelehealthConsentSheet
          open
          onClose={() => router.back()}
          onAccepted={() => {
            setConsentAsked(false);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    );
  }

  if (error) {
    return (
      <View style={shell}>
        <ErrorState title={k('consult.call.connectionError')} body={error} retryLabel={k('consult.call.backToConsult')} onRetry={() => router.back()} theme="dark" />
      </View>
    );
  }

  if (!token || !LiveKitRoom) {
    return (
      <View style={shell}>
        <ActivityIndicator accessibilityLabel={k('consult.call.preparing')} size="large" color={c.text.primary} />
        <Text style={{ ...scale(tk, 'small', 'regular'), color: c.text.onInverseSecondary, marginTop: 12 }}>{k('consult.call.preparing')}</Text>
      </View>
    );
  }

  const Room = LiveKitRoom;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg.canvas }} testID="room-screen">
      <Stack.Screen options={{ headerShown: false }} />
      <Room serverUrl={liveKitUrl} token={token} connect audio video onDisconnected={handleDisconnect}>
        <ActiveCallView onEndCall={handleDisconnect} />
      </Room>
    </View>
  );
}
