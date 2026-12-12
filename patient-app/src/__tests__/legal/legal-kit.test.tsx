import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { LegalDocument, NoticePage, legalBack, parseLegal } from '../../components/legal/LegalKit';
import { message } from '../../components/screen/ScreenKit';
import { applyRemoteConfig } from '../../core/config';

/**
 * Batch 13: the legal and notice template. Every text is a TEST value. What is proved: the policy text is split into
 * headings, paragraphs and bullets; the document asks the legal service for its key and language, shows the policy and
 * its version, shows the failure state with a working retry (also when the answer has no text), and back works with
 * and without a history (signed out: the sign-in); the notice page fires its two actions.
 */

const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => true) };
jest.mock('expo-router', () => ({
  get router() {
    return mockRouter;
  },
}));
jest.mock('react-native-localize', () => ({ getLocales: () => [], findBestLanguageTag: () => undefined }));
jest.mock('../../context/AppContext', () => ({ useApp: () => ({ isDark: false, lang: 'en', isRTL: false }) }));
jest.mock('../../utils/api', () => ({ BASE_URL: 'http://test', apiFetch: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { apiFetch } = require('../../utils/api') as { apiFetch: jest.Mock };

const k = (key: string, vars?: Record<string, string | number>) => message('en', key, vars);
const metrics = { frame: { x: 0, y: 0, width: 390, height: 844 }, insets: { top: 47, bottom: 34, left: 0, right: 0 } };
const wrap = (ui: React.ReactElement) => <SafeAreaProvider initialMetrics={metrics}>{ui}</SafeAreaProvider>;


describe('parseLegal', () => {
  it('splits headings, paragraphs and bullets', () => {
    const blocks = parseLegal('# Title\n\nFirst line\nsecond line\n\n• One\n- Two\n\nEnd');
    expect(blocks).toEqual([
      { kind: 'heading', text: 'Title' },
      { kind: 'paragraph', text: 'First line second line' },
      { kind: 'bullet', text: 'One' },
      { kind: 'bullet', text: 'Two' },
      { kind: 'paragraph', text: 'End' },
    ]);
  });
});

describe('LegalDocument', () => {
  afterEach(() => {
    applyRemoteConfig({ marketChoice: null });
    jest.clearAllMocks();
  });

  it('asks for its policy in the language and draws the text with its version', async () => {
    apiFetch.mockResolvedValue({ content: 'Test policy text.\n\n• Test point', version: '2', effective_date: '2026-01-05T00:00:00Z', market_id: 'SA' });
    await render(wrap(<LegalDocument policyKey="patient_terms" title="Terms" />));
    expect(await screen.findByText('Test policy text.')).toBeTruthy();
    expect(screen.getByText('Test point')).toBeTruthy();
    expect(screen.getByText(/Version 2/)).toBeTruthy();
    // A-48: through apiFetch (the x-market hint carrier), never a raw fetch.
    expect(apiFetch).toHaveBeenCalledWith('/legal/policy/patient_terms?lang=en');
  });

  it('shows the failure state and retries, also when the answer has no text', async () => {
    apiFetch.mockResolvedValueOnce({}).mockResolvedValueOnce({ content: 'Back again' });
    await render(wrap(<LegalDocument policyKey="privacy_policy" title="Privacy" />));
    expect(await screen.findByText(k('consult.error.title'))).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText(k('consult.retry')));
    });
    await waitFor(() => expect(screen.getByText('Back again')).toBeTruthy());
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it('shows the failure state when the service cannot be reached', async () => {
    apiFetch.mockRejectedValue(new Error('offline'));
    await render(wrap(<LegalDocument policyKey="privacy_policy" title="Privacy" />));
    expect(await screen.findByText(k('consult.error.title'))).toBeTruthy();
  });

  it('A-48: an explicit Egypt choice never shows the Saudi-stamped text', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    apiFetch.mockResolvedValue({ content: 'Saudi test terms', version: '1', market_id: 'SA' });
    await render(wrap(<LegalDocument policyKey="patient_terms" title="Terms" />));
    expect(await screen.findByText(k('consult.error.title'))).toBeTruthy();
    expect(screen.queryByText('Saudi test terms')).toBeNull();
  });

  it('A-48: an explicit choice shows its own market text, and refuses an unstamped answer', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    apiFetch.mockResolvedValueOnce({ content: 'Egypt test terms', version: '1', market_id: 'EG' });
    const first = await render(wrap(<LegalDocument policyKey="patient_terms" title="Terms" />));
    expect(await screen.findByText('Egypt test terms')).toBeTruthy();
    await first.unmount();
    apiFetch.mockResolvedValueOnce({ content: 'Unstamped test terms', version: '1' });
    await render(wrap(<LegalDocument policyKey="patient_terms" title="Terms" />));
    expect(await screen.findByText(k('consult.error.title'))).toBeTruthy();
    expect(screen.queryByText('Unstamped test terms')).toBeNull();
  });

  it('A-48: a draft market refusal (4xx) is the honest failure state, not another market text', async () => {
    applyRemoteConfig({ marketChoice: 'EG' });
    apiFetch.mockRejectedValue(new Error('market_not_available'));
    await render(wrap(<LegalDocument policyKey="patient_terms" title="Terms" />));
    expect(await screen.findByText(k('consult.error.title'))).toBeTruthy();
  });
});

describe('legalBack and NoticePage', () => {
  it('goes back with a history and to the sign-in without one', () => {
    mockRouter.canGoBack.mockReturnValueOnce(true);
    legalBack();
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
    mockRouter.canGoBack.mockReturnValueOnce(false);
    legalBack();
    expect(mockRouter.replace).toHaveBeenCalledWith('/(auth)/login');
  });

  it('fires both actions of the notice', async () => {
    const onPrimary = jest.fn();
    const onSecondary = jest.fn();
    await render(wrap(<NoticePage headline="Head" body="Body" primary={{ label: 'Go', onPress: onPrimary }} secondary={{ label: 'Out', onPress: onSecondary }} />));
    fireEvent.press(screen.getByLabelText('Go'));
    fireEvent.press(screen.getByLabelText('Out'));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onSecondary).toHaveBeenCalledTimes(1);
  });
});
