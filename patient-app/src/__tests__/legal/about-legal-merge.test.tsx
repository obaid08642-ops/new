import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { HelpView } from '../../components/account/HelpView';
import AboutRedirect from '../../../app/settings/about';
import TermsRedirect from '../../../app/settings/terms';
import RefundRedirect from '../../../app/settings/refund-policy';
import TelehealthRedirect from '../../../app/settings/telehealth-consent';
import { message } from '../../components/screen/ScreenKit';

/**
 * Settings merge (OD-6, merge map section 3): About and legal shows the refund policy and the telehealth consent as
 * sections (TEST texts), `?doc=` opens one, and the two old routes redirect to it keeping that anchor.
 */

let mockParams: Record<string, string> = { tab: 'legal' };
const mockRedirect = jest.fn();
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true), setParams: jest.fn() };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
  useLocalSearchParams: () => mockParams,
  Redirect: (props: { href: unknown }) => {
    mockRedirect(props.href);
    return null;
  },
}));
jest.mock('react-native-localize', () => ({ getLocales: () => [], findBestLanguageTag: () => undefined }));
jest.mock('../../context/AppContext', () => ({ useApp: () => ({ isDark: false, lang: 'en', isRTL: false }) }));
jest.mock('../../utils/api', () => ({ BASE_URL: 'http://test', apiFetch: jest.fn(() => Promise.resolve([])) }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { apiFetch } = require('../../utils/api') as { apiFetch: jest.Mock };

const k = (key: string) => message('en', key);
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const wrap = (ui: React.ReactElement) => <SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>;

describe('About and legal', () => {
  afterEach(() => {
    jest.clearAllMocks();
    apiFetch.mockImplementation(() => Promise.resolve([]));
  });

  it('lists both documents as sections and opens one on its row', async () => {
    apiFetch.mockImplementation((path: string) => Promise.resolve(path.startsWith('/legal/policy/') ? { content: 'Test refund text' } : []));
    await render(wrap(<HelpView />));
    expect(screen.getByText(k('legal.refund.title'))).toBeTruthy();
    expect(screen.getByText(k('legal.telehealth.title'))).toBeTruthy();
    expect(apiFetch.mock.calls.some(([path]) => String(path).startsWith('/legal/policy/'))).toBe(false);
    await fireEvent.press(screen.getByTestId('legal-refund_policy-toggle'));
    expect(await screen.findByText('Test refund text')).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledWith('/legal/policy/refund_policy?lang=en');
  });

  it('opens the consent section from the deep-link anchor', async () => {
    mockParams = { tab: 'legal', doc: 'telehealth_consent' };
    apiFetch.mockImplementation((path: string) => Promise.resolve(path.startsWith('/legal/policy/') ? { content: 'Test consent text' } : []));
    await render(wrap(<HelpView />));
    expect(await screen.findByText('Test consent text')).toBeTruthy();
    expect(apiFetch).toHaveBeenCalledWith('/legal/policy/telehealth_consent?lang=en');
    mockParams = { tab: 'legal' };
  });

  it('redirects the old routes to the legal tab with the document anchor', async () => {
    await render(<RefundRedirect />);
    expect(mockRedirect).toHaveBeenLastCalledWith({ pathname: '/settings/help', params: { tab: 'legal', doc: 'refund_policy' } });
    await render(<AboutRedirect />);
    expect(mockRedirect).toHaveBeenLastCalledWith({ pathname: '/settings/help', params: { tab: 'about' } });
    await render(<TermsRedirect />);
    expect(mockRedirect).toHaveBeenLastCalledWith({ pathname: '/settings/help', params: { tab: 'legal' } });
    await render(<TelehealthRedirect />);
    expect(mockRedirect).toHaveBeenLastCalledWith({ pathname: '/settings/help', params: { tab: 'legal', doc: 'telehealth_consent' } });
  });
});
