import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import OtpScreen from '../../../app/(auth)/otp';

/** audit5 F-02: registration must honor the backend's otp_sent flag. When no channel exists
 *  (otp_no_channel: no e-mail, no signed-in device; there is no SMS), the OTP screen is told via
 *  sent=0 so it states the code could not be sent and offers resend immediately — the same
 *  handling as the web register form — instead of pretending a code is on its way.
 *
 *  The register half is asserted on the screen source (the reminders-tab precedent in
 *  layout-followups.test.tsx): the full form interaction cannot be driven in this harness
 *  because RN 0.88 renders the agree checkbox's Pressable handler outside the host tree
 *  RNTL v14 can press. The OTP half — the user-visible state — is rendered for real below. */

const mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-native-localize', () => ({ getLocales: () => [{ languageCode: 'en' }], findBestLanguageTag: () => undefined }));
jest.mock('react-redux', () => ({ useDispatch: () => jest.fn() }));
jest.mock('../../context/AppContext', () => ({ useApp: () => ({ isDark: false, lang: 'en', isRTL: false }) }));
jest.mock('../../components/NabdLogo', () => ({ NabdLogo: () => null }));
jest.mock('../../components/LocalizedAlert', () => ({ showLocalizedAlert: jest.fn() }));

const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } };

describe('register honors otp_sent (audit5 F-02) — source shape', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../../app/(auth)/register.tsx'), 'utf8');
  it('captures the registerPatient result instead of discarding it', () => {
    expect(src).toMatch(/const res = await registerPatient\(/);
  });
  it('routes with sent=0 exactly when otp_sent is false, and omits it otherwise', () => {
    expect(src).toMatch(/res\.otp_sent === false \? \{ sent: '0' \} : \{\}/);
  });
});

describe('the OTP screen with sent=0 (audit5 F-02) — rendered', () => {
  beforeEach(() => {
    for (const k of Object.keys(mockParams)) delete mockParams[k];
  });

  it('states the code could not be sent and offers resend immediately', async () => {
    Object.assign(mockParams, { identifier: 'patient@example.com', mode: 'register', sent: '0' });
    await render(<SafeAreaProvider initialMetrics={metrics}><OtpScreen /></SafeAreaProvider>);
    expect(screen.getByText("We couldn't send a code to this account. Sign in with your password or use another email.")).toBeTruthy();
    // timer starts at 0 in this state, so the resend link is there instead of a countdown
    expect(screen.getByText('Resend code')).toBeTruthy();
  });

  it('without sent=0 it keeps the normal sent state (no no-channel notice)', async () => {
    Object.assign(mockParams, { identifier: 'patient@example.com', mode: 'register' });
    await render(<SafeAreaProvider initialMetrics={metrics}><OtpScreen /></SafeAreaProvider>);
    expect(screen.queryByText("We couldn't send a code to this account. Sign in with your password or use another email.")).toBeNull();
  });
});
